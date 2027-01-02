import { handleReminderConfirm, handleReminderSync, handleReminderUnsubscribe, runReminderSchedule, type ReminderEnv } from './reminders';
import { handleEasyAccessConfirmPage, handleEasyAccessOAuthCallback, handleEasyAccessOAuthUrl, handleEasyAccessOtp, handleEasyAccessPreferences, handleEasyAccessSessionPoll, handleEasyAccessVerify } from './easyaccess';
import { handleCalendarAuthorizeUrl, handleCalendarCallback, handleCalendarConnectWithRefresh, handleCalendarDisconnect, handleCalendarStatus, handleCalendarSync, type CalendarEnv } from './calendar';

const VERIFY_PATH = '/__turnstile/verify';
const REMINDERS_PREFIX = '/__reminders/';
const EASYACCESS_PREFIX = '/__easyaccess/';
const CALENDAR_PREFIX = '/__calendar/';
const HUMAN_COOKIE_NAME = 'bq_human';
const HUMAN_COOKIE_MAX_AGE_SECONDS = 24 * 60 * 60;
const TURNSTILE_TOKEN_MAX_LENGTH = 2048;
const LOCAL_RATE_LIMIT = 10;
const LOCAL_RATE_WINDOW_MS = 60_000;

type AssetsBinding = {
  fetch(request: Request): Promise<Response>;
};

type RateLimitBinding = {
  limit(input: { key: string }): Promise<{ success: boolean }>;
};

export type TurnstileEnv = {
  ASSETS: AssetsBinding;
  NEXT_PUBLIC_TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_VERIFY_RATE_LIMITER?: RateLimitBinding;
} & ReminderEnv & CalendarEnv;

type TurnstileSiteverifyResult = {
  success?: boolean;
  'error-codes'?: string[];
};

const localAttempts = new Map<string, { count: number; resetAt: number }>();
let degradationNoteShown = false;

export async function handleRequest(request: Request, env: TurnstileEnv): Promise<Response> {
  const url = new URL(request.url);
  if (url.pathname === VERIFY_PATH) {
    return handleVerification(request, env);
  }
  if (url.pathname.startsWith(CALENDAR_PREFIX)) {
    if (url.pathname === '/__calendar/authorize-url') return handleCalendarAuthorizeUrl(request, env);
    if (url.pathname === '/__calendar/callback') return handleCalendarCallback(request, env);
    if (url.pathname === '/__calendar/connect-with-refresh') return handleCalendarConnectWithRefresh(request, env);
    if (url.pathname === '/__calendar/sync') return handleCalendarSync(request, env);
    if (url.pathname === '/__calendar/status') return handleCalendarStatus(request, env);
    if (url.pathname === '/__calendar/disconnect') return handleCalendarDisconnect(request, env);
    return jsonResponse({ ok: false, error: 'not_found' }, 404);
  }
  if (url.pathname.startsWith(EASYACCESS_PREFIX)) {
    if (url.pathname === '/__easyaccess/confirm') return handleEasyAccessConfirmPage(request);
    if (url.pathname === '/__easyaccess/oauth-url') return handleEasyAccessOAuthUrl(request, env);
    if (url.pathname === '/__easyaccess/callback') return handleEasyAccessOAuthCallback(request, env);
    if (url.pathname === '/__easyaccess/session-poll') return handleEasyAccessSessionPoll(request, env);
    if (url.pathname === '/__easyaccess/otp') return handleEasyAccessOtp(request, env);
    if (url.pathname === '/__easyaccess/verify') return handleEasyAccessVerify(request, env);
    if (url.pathname === '/__easyaccess/preferences') return handleEasyAccessPreferences(request, env);
    return jsonResponse({ ok: false, error: 'not_found' }, 404);
  }
  if (url.pathname.startsWith(REMINDERS_PREFIX)) {
    if (url.pathname === '/__reminders/sync') return handleReminderSync(request, env);
    if (url.pathname === '/__reminders/unsubscribe') return handleReminderUnsubscribe(request, env);
    if (url.pathname === '/__reminders/confirm') return handleReminderConfirm(request, env);
    return jsonResponse({ ok: false, error: 'not_found' }, 404);
  }

  const assetResponse = await env.ASSETS.fetch(request);
  const siteKey = env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim();
  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();

  if (!siteKey || !secretKey) {
    noteDegradedMode();
    return assetResponse;
  }

  if (request.method !== 'GET' || !isHtmlResponse(assetResponse)) {
    return assetResponse;
  }

  if (isLifecyclePagePath(url.pathname)) {
    return assetResponse;
  }

  if (await hasValidHumanCookie(request, secretKey)) {
    return withHtmlCacheHeaders(assetResponse);
  }

  return renderHumanCheck(assetResponse, siteKey);
}

export async function handleVerification(request: Request, env: TurnstileEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405, {
      allow: 'POST',
    });
  }

  const secretKey = env.TURNSTILE_SECRET_KEY?.trim();
  if (!env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || !secretKey) {
    noteDegradedMode();
    return jsonResponse({ ok: false, error: 'turnstile_not_configured' }, 503);
  }

  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  if (await isRateLimited(env, ip)) {
    return jsonResponse({ ok: false, error: 'rate_limited' }, 429, {
      'retry-after': '60',
    });
  }

  let token: unknown;
  try {
    const body = await request.json() as { token?: unknown };
    token = body.token;
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  if (typeof token !== 'string' || token.length === 0 || token.length > TURNSTILE_TOKEN_MAX_LENGTH) {
    return jsonResponse({ ok: false, error: 'invalid_token' }, 400);
  }

  let verification: TurnstileSiteverifyResult;
  try {
    const siteverifyResponse = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        secret: secretKey,
        response: token,
        remoteip: ip === 'unknown' ? undefined : ip,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    verification = await siteverifyResponse.json() as TurnstileSiteverifyResult;
  } catch (error) {
    console.warn('Turnstile siteverify request failed', error);
    return jsonResponse({ ok: false, error: 'siteverify_unavailable' }, 502);
  }

  if (!verification.success) {
    console.warn('Turnstile verification rejected', verification['error-codes'] ?? []);
    return jsonResponse({ ok: false, error: 'verification_failed' }, 403);
  }

  const expiresAt = Date.now() + HUMAN_COOKIE_MAX_AGE_SECONDS * 1000;
  const cookieValue = await createHumanCookieValue(expiresAt, secretKey);
  return jsonResponse({ ok: true }, 200, {
    'set-cookie': `${HUMAN_COOKIE_NAME}=${cookieValue}; Path=/; Max-Age=${HUMAN_COOKIE_MAX_AGE_SECONDS}; HttpOnly; Secure; SameSite=Lax`,
  });
}

async function isRateLimited(env: TurnstileEnv, ip: string): Promise<boolean> {
  if (!consumeLocalRateLimit(ip)) {
    return true;
  }

  if (!env.TURNSTILE_VERIFY_RATE_LIMITER) {
    return false;
  }

  try {
    const result = await env.TURNSTILE_VERIFY_RATE_LIMITER.limit({ key: `turnstile-verify:${ip}` });
    return !result.success;
  } catch (error) {
    console.warn('Turnstile rate-limit binding unavailable; using local fallback only', error);
    return false;
  }
}

function consumeLocalRateLimit(ip: string): boolean {
  const now = Date.now();
  const current = localAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    if (localAttempts.size >= 1_000) {
      for (const [key, attempt] of localAttempts) {
        if (attempt.resetAt <= now) {
          localAttempts.delete(key);
        }
      }
      if (localAttempts.size >= 1_000) {
        localAttempts.clear();
      }
    }
    localAttempts.set(ip, { count: 1, resetAt: now + LOCAL_RATE_WINDOW_MS });
    return true;
  }

  if (current.count >= LOCAL_RATE_LIMIT) {
    return false;
  }

  current.count += 1;
  return true;
}

async function hasValidHumanCookie(request: Request, secretKey: string): Promise<boolean> {
  const value = readCookie(request.headers.get('cookie'), HUMAN_COOKIE_NAME);
  if (!value) {
    return false;
  }

  const [version, expiresAtText, signature, extra] = value.split('.');
  if (extra !== undefined || version !== 'v1' || !/^\d+$/.test(expiresAtText) || !/^[a-f0-9]{64}$/.test(signature)) {
    return false;
  }

  const expiresAt = Number(expiresAtText);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Date.now()) {
    return false;
  }

  const expected = await signHumanCookiePayload(`${version}.${expiresAtText}`, secretKey);
  return constantTimeEqual(signature, expected);
}

async function createHumanCookieValue(expiresAt: number, secretKey: string): Promise<string> {
  const payload = `v1.${expiresAt}`;
  const signature = await signHumanCookiePayload(payload, secretKey);
  return `${payload}.${signature}`;
}

async function signHumanCookiePayload(payload: string, secretKey: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secretKey),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`betterquest-human:${payload}`));
  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqual(left: string, right: string): boolean {
  if (left.length !== right.length) {
    return false;
  }

  let difference = 0;
  for (let index = 0; index < left.length; index += 1) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  }
  return difference === 0;
}

function readCookie(header: string | null, name: string): string | null {
  if (!header) {
    return null;
  }

  for (const part of header.split(';')) {
    const [cookieName, ...rest] = part.trim().split('=');
    if (cookieName === name) {
      return rest.join('=');
    }
  }
  return null;
}

export function isLifecyclePagePath(pathname: string): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  return normalized === '/thank-you' || normalized === '/uninstall';
}

function isHtmlResponse(response: Response): boolean {
  return response.headers.get('content-type')?.toLowerCase().includes('text/html') ?? false;
}

function withHtmlCacheHeaders(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-store');
  headers.set('vary', appendVary(headers.get('vary'), 'Cookie'));
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

async function renderHumanCheck(assetResponse: Response, siteKey: string): Promise<Response> {
  const html = await assetResponse.text();
  const injection = buildHumanCheckMarkup(siteKey);
  const injectedHtml = /<\/body\s*>/i.test(html)
    ? html.replace(/<\/body\s*>/i, `${injection}</body>`)
    : `${html}${injection}`;

  const headers = new Headers(assetResponse.headers);
  headers.delete('content-length');
  headers.delete('etag');
  headers.set('cache-control', 'no-store');
  headers.set('vary', appendVary(headers.get('vary'), 'Cookie'));

  const csp = headers.get('content-security-policy');
  if (csp) {
    headers.set('content-security-policy', cspWithTurnstile(csp));
  }

  return new Response(injectedHtml, {
    status: assetResponse.status,
    statusText: assetResponse.statusText,
    headers,
  });
}

export function cspWithTurnstile(csp: string): string {
  const additions: Record<string, string[]> = {
    'script-src': ['https://challenges.cloudflare.com'],
    'connect-src': ["'self'", 'https://challenges.cloudflare.com'],
    'frame-src': ['https://challenges.cloudflare.com'],
  };
  const directives = new Map<string, string[]>();

  for (const directive of csp.split(';')) {
    const parts = directive.trim().split(/\s+/).filter(Boolean);
    if (parts.length > 0) {
      directives.set(parts[0].toLowerCase(), parts.slice(1));
    }
  }

  for (const [name, sources] of Object.entries(additions)) {
    const existing = directives.get(name) ?? [];
    const merged = existing.filter((source) => source !== "'none'");
    for (const source of sources) {
      if (!merged.includes(source)) {
        merged.push(source);
      }
    }
    directives.set(name, merged);
  }

  return [...directives.entries()]
    .map(([name, sources]) => [name, ...sources].join(' '))
    .join('; ');
}

function appendVary(existing: string | null, value: string): string {
  if (!existing) {
    return value;
  }
  const values = existing.split(',').map((entry) => entry.trim().toLowerCase());
  return values.includes(value.toLowerCase()) ? existing : `${existing}, ${value}`;
}

function buildHumanCheckMarkup(siteKey: string): string {
  const escapedSiteKey = escapeHtmlAttribute(siteKey);
  return `
<div id="bq-human-check" data-bq-turnstile-gate data-site-key="${escapedSiteKey}">
  <style>
    html.bq-human-check-open{overflow:hidden}#bq-human-check{position:fixed;inset:0;z-index:2147483000;color:#f4f1eb;font-family:"Avenir Next",Avenir,"Century Gothic",Futura,sans-serif;color-scheme:dark}#bq-human-check .bq-human-check__backdrop{position:absolute;inset:0;background:rgba(8,8,8,.68);backdrop-filter:blur(18px) saturate(1.08);-webkit-backdrop-filter:blur(18px) saturate(1.08)}#bq-human-check .bq-human-check__card{position:absolute;left:50%;top:50%;width:min(92vw,27rem);transform:translate(-50%,-50%);padding:2rem;border:1px solid rgba(255,255,255,.14);border-radius:1.5rem;background:linear-gradient(145deg,rgba(24,24,27,.96),rgba(12,12,14,.94));box-shadow:0 2rem 6rem rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.08);text-align:center;outline:none}#bq-human-check .bq-human-check__card::before{content:"";position:absolute;inset:-1px;border-radius:inherit;pointer-events:none;background:linear-gradient(135deg,rgba(129,140,248,.34),transparent 38%,rgba(168,85,247,.28));mask:linear-gradient(#000,#000) content-box,linear-gradient(#000,#000);mask-composite:exclude;padding:1px}#bq-human-check img{width:3rem;height:3rem;margin:0 auto 1.1rem;display:block;filter:drop-shadow(0 .5rem 1.25rem rgba(129,140,248,.3))}#bq-human-check .bq-human-check__eyebrow{margin:0 0 .55rem;color:#a855f7;font-family:"SFMono-Regular","Cascadia Mono",Consolas,monospace;font-size:.72rem;font-weight:700;letter-spacing:.12em;text-transform:uppercase}#bq-human-check h2{margin:0;font-size:clamp(1.65rem,5vw,2.15rem);line-height:1.05;letter-spacing:-.045em;font-weight:650}#bq-human-check .bq-human-check__copy{margin:.9rem auto 1.35rem;max-width:21rem;color:#aaa7a1;font-size:.92rem;line-height:1.6}#bq-human-check [data-bq-turnstile-widget]{display:flex;min-height:2rem;justify-content:center;align-items:center}#bq-human-check [data-bq-turnstile-status]{min-height:1.4rem;margin:.85rem 0 0;color:#d8d4cc;font-size:.82rem}#bq-human-check [data-bq-turnstile-retry]{margin-top:.85rem;padding:.62rem 1.05rem;border:1px solid rgba(255,255,255,.16);border-radius:999px;color:#f4f1eb;background:#18181b;font:inherit;font-size:.82rem;font-weight:750;cursor:pointer}#bq-human-check [data-bq-turnstile-retry]:hover{border-color:rgba(255,255,255,.3);background:#27272a}#bq-human-check noscript p{margin:1rem 0 0;color:#f4f1eb;font-weight:700}@media (prefers-reduced-motion:no-preference){#bq-human-check .bq-human-check__card{animation:bq-human-check-in .38s cubic-bezier(.16,1,.3,1)}@keyframes bq-human-check-in{from{opacity:0;transform:translate(-50%,-48%) scale(.98)}to{opacity:1;transform:translate(-50%,-50%) scale(1)}}}
  </style>
  <div class="bq-human-check__backdrop" aria-hidden="true"></div>
  <section class="bq-human-check__card" role="dialog" aria-modal="true" aria-labelledby="bq-human-check-title" aria-describedby="bq-human-check-copy" tabindex="-1">
    <img src="/brand/BetterQuestFavicon.svg" alt="" width="48" height="48" />
    <p class="bq-human-check__eyebrow">Quick human check</p>
    <h2 id="bq-human-check-title">One quick check before BetterQuest.</h2>
    <p class="bq-human-check__copy" id="bq-human-check-copy">We use a lightweight Cloudflare check once a day to keep bots out and the site fast for real people.</p>
    <div data-bq-turnstile-widget></div>
    <p data-bq-turnstile-status role="status">Checking that you’re human…</p>
    <button type="button" data-bq-turnstile-retry hidden>Try again</button>
    <noscript><p>Turn on JavaScript to finish this quick check.</p></noscript>
  </section>
  <script src="/turnstile-gate.js" defer></script>
</div>`;
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function jsonResponse(body: Record<string, unknown>, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

function noteDegradedMode(): void {
  if (!degradationNoteShown) {
    degradationNoteShown = true;
    console.info('Turnstile keys are not configured; serving BetterQuest without the human check.');
  }
}

export default {
  fetch: handleRequest,
  scheduled: async (_event: unknown, env: TurnstileEnv) => {
    const result = await runReminderSchedule(env);
    if (result.checked) console.info(`Reminder pass checked ${result.checked} subscription(s), sent ${result.sent}.`);
  },
};
