/**
 * Atomize0 Lightweight First-Party Telemetry Client (<5KB, zero dependencies)
 * Captures:
 * - Page views (including SPA history navigation)
 * - Visibility- and idle-aware active engaged time (never inflated by background tabs)
 * - Scroll depth (0-100%) and interaction counts
 * - Core Web Vitals (LCP, INP, CLS, TTFB, FCP)
 * - Client JS errors & unhandled promise rejections
 * - Custom app-specific feature events (UTMap routes/searches/layers, UTMAX, bIDA, etc.)
 *
 * Geo, city, region, timezone, Cloudflare edge PoP, and ASN/UT Campus detection
 * are enriched automatically at the edge from `request.cf` by atomize0.iexdevs.com.
 */

export type AtomizeAppId = 'utmax' | 'utmap' | 'bida' | 'iexdevs' | 'betterquest';

export interface AtomizeFeatureInput {
  eventName: string;
  category?: string;
  label?: string;
  secondaryLabel?: string;
  mode?: string;
  numValue?: number;
  props?: Record<string, string | number | boolean>;
}

const DEFAULT_ENDPOINT = 'https://atomize0.iexdevs.com/api/ingest';
const SESSION_TIMEOUT_MS = 30 * 60_000;
const IDLE_TIMEOUT_MS = 30_000;
const HEARTBEAT_MS = 15_000;

interface ActiveTracker {
  trackFeature: (input: AtomizeFeatureInput) => void;
  trackPageView: (route?: string) => void;
  destroy: () => void;
}

declare global {
  interface Window {
    __atomize0?: ActiveTracker;
  }
}

export function initAtomize0(config: { app: AtomizeAppId; endpoint?: string }): ActiveTracker {
  if (typeof window === 'undefined') {
    return { trackFeature: () => undefined, trackPageView: () => undefined, destroy: () => undefined };
  }
  if (window.__atomize0) return window.__atomize0;

  const endpoint = config.endpoint || DEFAULT_ENDPOINT;
  const app = config.app;

  // Privacy-safe anonymous visitor token (random UUID, no PII)
  let visitorToken = '';
  try {
    const key = `atomize0.vt.${app}`;
    visitorToken = localStorage.getItem(key) || '';
    if (!visitorToken) {
      visitorToken = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(key, visitorToken);
    }
  } catch {
    visitorToken = '';
  }

  let sessionId = '';
  function ensureSessionId(): string {
    const now = Date.now();
    try {
      const idKey = `atomize0.sid.${app}`;
      const tsKey = `atomize0.sts.${app}`;
      const prevId = sessionStorage.getItem(idKey);
      const prevTs = Number(sessionStorage.getItem(tsKey) || '0');
      if (prevId && now - prevTs < SESSION_TIMEOUT_MS) {
        sessionStorage.setItem(tsKey, String(now));
        return prevId;
      }
      const nextId = crypto.randomUUID ? crypto.randomUUID() : `${now}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem(idKey, nextId);
      sessionStorage.setItem(tsKey, String(now));
      return nextId;
    } catch {
      if (!sessionId) {
        sessionId = `${now}-${Math.random().toString(36).slice(2)}`;
      }
      return sessionId;
    }
  }

  const queue: Record<string, unknown>[] = [];
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  function enqueue(ev: Record<string, unknown>, immediate = false) {
    queue.push({ ...ev, app, ts: Date.now() });
    if (immediate || queue.length >= 10) {
      flush(immediate);
    } else if (!flushTimer) {
      flushTimer = setTimeout(() => flush(false), 1500);
    }
  }

  function flush(useBeacon = false) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (queue.length === 0) return;
    const batch = queue.splice(0, 40);
    const payload = JSON.stringify({ events: batch });

    try {
      if (useBeacon && navigator.sendBeacon) {
        const blob = new Blob([payload], { type: 'application/json' });
        if (navigator.sendBeacon(endpoint, blob)) return;
      }
      void fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: payload,
        keepalive: true,
        mode: 'cors',
        credentials: 'omit',
      }).catch(() => undefined);
    } catch {
      // swallow telemetry failures
    }
  }

  // Engagement state
  let currentRoute = window.location.pathname || '/';
  // Document-load Web Vitals are attributed to the route that actually loaded the page,
  // not to whatever route the user happens to be on when the beacon flushes.
  const vitalRoute = currentRoute;
  let currentViewId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}`;
  const sessionStart = Date.now();
  let lastTick = Date.now();
  let lastInteraction = Date.now();
  let sessionActiveMs = 0;
  let viewActiveMs = 0;
  let maxScroll = 0;
  let interactions = 0;

  function tickEngagement() {
    const now = Date.now();
    const delta = now - lastTick;
    lastTick = now;
    if (
      document.visibilityState === 'visible' &&
      now - lastInteraction <= IDLE_TIMEOUT_MS &&
      delta > 0 &&
      delta < 60_000
    ) {
      sessionActiveMs += delta;
      viewActiveMs += delta;
    }
  }

  function updateScroll() {
    const doc = document.documentElement;
    const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
    const pct = Math.min(100, Math.max(0, Math.round((window.scrollY / scrollable) * 100)));
    if (pct > maxScroll) maxScroll = pct;
  }

  function onInteract() {
    lastInteraction = Date.now();
    interactions += 1;
  }

  function sendHeartbeat(type: 'heartbeat' | 'page_leave') {
    tickEngagement();
    updateScroll();
    enqueue(
      {
        type,
        sessionId: ensureSessionId(),
        viewId: currentViewId,
        visitorToken,
        route: currentRoute,
        // Session-accumulated active time and per-view active time are distinct:
        // the worker applies activeMs to sessions and viewActiveMs to page_views.
        activeMs: Math.round(sessionActiveMs),
        viewActiveMs: Math.round(viewActiveMs),
        totalMs: Math.round(Date.now() - sessionStart),
        scrollDepth: maxScroll,
        interactions,
      },
      type === 'page_leave',
    );
  }

  function trackPageView(routeOverride?: string) {
    const nextRoute = routeOverride || window.location.pathname || '/';
    if (nextRoute !== currentRoute && viewActiveMs > 0) {
      sendHeartbeat('page_leave');
    }
    currentRoute = nextRoute;
    currentViewId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    viewActiveMs = 0;
    maxScroll = 0;

    const params = new URLSearchParams(window.location.search);
    const nav = navigator as Navigator & { connection?: { effectiveType?: string } };
    const colorScheme = window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';

    enqueue({
      type: 'pageview',
      sessionId: ensureSessionId(),
      viewId: currentViewId,
      visitorToken,
      route: currentRoute,
      referrer: document.referrer || '',
      utmSource: params.get('utm_source') || '',
      utmMedium: params.get('utm_medium') || '',
      utmCampaign: params.get('utm_campaign') || '',
      viewportW: window.innerWidth,
      viewportH: window.innerHeight,
      colorScheme,
      language: navigator.language || '',
      connectionType: nav.connection?.effectiveType || '',
    });
  }

  function trackFeature(input: AtomizeFeatureInput) {
    // For UTMap route requests: label = origin, secondaryLabel = destination,
    // mode = travel mode, numValue = optional route computation duration in ms.
    enqueue({
      type: 'feature',
      sessionId: ensureSessionId(),
      visitorToken,
      route: currentRoute,
      eventName: input.eventName,
      category: input.category || 'feature',
      label: input.label || '',
      secondaryLabel: input.secondaryLabel || '',
      mode: input.mode || '',
      numValue: input.numValue ?? 0,
      props: input.props || {},
    });
  }

  // Core Web Vitals via native PerformanceObserver (zero deps)
  const sentVitals = new Set<string>();
  const vitalObservers: PerformanceObserver[] = [];
  let flushVitals: () => void = () => undefined;
  function reportVital(metric: string, value: number) {
    if (sentVitals.has(metric) || !Number.isFinite(value) || value < 0) return;
    sentVitals.add(metric);
    enqueue({
      type: 'vital',
      sessionId: ensureSessionId(),
      visitorToken,
      route: vitalRoute,
      metric,
      value: Math.round(metric === 'CLS' ? value * 1000 : value) / (metric === 'CLS' ? 1000 : 1),
    });
  }

  try {
    const navEntry = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
    if (navEntry && navEntry.responseStart > 0) {
      reportVital('TTFB', navEntry.responseStart);
    }
    if (typeof PerformanceObserver !== 'undefined') {
      let lcpValue = 0;
      let clsValue = 0;
      let inpValue = 0;

      const lcpObs = new PerformanceObserver((list) => {
        const entries = list.getEntries();
        const last = entries[entries.length - 1];
        if (last) lcpValue = last.startTime;
      });
      lcpObs.observe({ type: 'largest-contentful-paint', buffered: true });
      vitalObservers.push(lcpObs);

      const clsObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries() as Array<PerformanceEntry & { value?: number; hadRecentInput?: boolean }>) {
          if (!entry.hadRecentInput && typeof entry.value === 'number') {
            clsValue += entry.value;
          }
        }
      });
      clsObs.observe({ type: 'layout-shift', buffered: true });
      vitalObservers.push(clsObs);

      const fcpObs = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.name === 'first-contentful-paint') {
            reportVital('FCP', entry.startTime);
          }
        }
      });
      fcpObs.observe({ type: 'paint', buffered: true });
      vitalObservers.push(fcpObs);

      // INP: the highest-duration interaction (Event Timing API, durationThreshold 16ms).
      // Falls back to first-input on browsers without Event Timing support.
      try {
        const inpObs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const duration = typeof entry.duration === 'number' ? entry.duration : 0;
            if (duration > inpValue) inpValue = duration;
          }
        });
        inpObs.observe({ type: 'event', buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
        vitalObservers.push(inpObs);
      } catch {
        try {
          const firstInputObs = new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const duration = typeof entry.duration === 'number' ? entry.duration : 0;
              if (duration > inpValue) inpValue = duration;
            }
          });
          firstInputObs.observe({ type: 'first-input', buffered: true } as PerformanceObserverInit);
          vitalObservers.push(firstInputObs);
        } catch {
          // INP unsupported in this browser
        }
      }

      // reportVital dedupes per metric, so a flush before any interaction can still
      // return later and report INP once a real interaction has been observed.
      flushVitals = () => {
        if (inpValue > 0) reportVital('INP', inpValue);
        if (lcpValue > 0) reportVital('LCP', lcpValue);
        if (clsValue >= 0) reportVital('CLS', clsValue);
      };
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushVitals();
      });
    }
  } catch {
    // ignore unsupported PerformanceObserver types
  }

  // Client JS Error capture
  const onError = (e: ErrorEvent) => {
    if (!e.message) return;
    enqueue({
      type: 'error',
      sessionId: ensureSessionId(),
      visitorToken,
      route: currentRoute,
      message: e.message.slice(0, 220),
    });
  };
  const onRejection = (e: PromiseRejectionEvent) => {
    const msg =
      e.reason instanceof Error
        ? e.reason.message
        : typeof e.reason === 'string'
          ? e.reason
          : 'Unhandled promise rejection';
    enqueue({
      type: 'error',
      sessionId: ensureSessionId(),
      visitorToken,
      route: currentRoute,
      message: msg.slice(0, 220),
    });
  };

  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);
  window.addEventListener('pointerdown', onInteract, { passive: true });
  window.addEventListener('keydown', onInteract, { passive: true });
  window.addEventListener('scroll', updateScroll, { passive: true });

  const onVis = () => {
    if (document.visibilityState === 'hidden') {
      flushVitals();
      sendHeartbeat('page_leave');
    } else {
      lastTick = Date.now();
      lastInteraction = Date.now();
    }
  };
  const onPageHide = () => {
    flushVitals();
    sendHeartbeat('page_leave');
  };
  document.addEventListener('visibilitychange', onVis);
  window.addEventListener('pagehide', onPageHide);

  // Hook SPA navigation (pushState / popstate)
  const origPush = history.pushState.bind(history);
  history.pushState = (...args) => {
    origPush(...args);
    if (window.location.pathname !== currentRoute) {
      trackPageView(window.location.pathname);
    }
  };
  const onPop = () => {
    if (window.location.pathname !== currentRoute) {
      trackPageView(window.location.pathname);
    }
  };
  window.addEventListener('popstate', onPop);

  const hbInterval = setInterval(() => {
    tickEngagement();
    if (document.visibilityState === 'visible') {
      sendHeartbeat('heartbeat');
    }
  }, HEARTBEAT_MS);

  // Initial pageview
  trackPageView(window.location.pathname || '/');

  const api: ActiveTracker = {
    trackFeature,
    trackPageView,
    destroy() {
      clearInterval(hbInterval);
      for (const obs of vitalObservers) {
        try {
          obs.disconnect();
        } catch {
          // ignore
        }
      }
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('pointerdown', onInteract);
      window.removeEventListener('keydown', onInteract);
      window.removeEventListener('scroll', updateScroll);
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('popstate', onPop);
      history.pushState = origPush;
      delete window.__atomize0;
    },
  };

  window.__atomize0 = api;
  return api;
}

export function trackAtomizeFeature(input: AtomizeFeatureInput): void {
  if (typeof window !== 'undefined' && window.__atomize0) {
    window.__atomize0.trackFeature(input);
  }
}
