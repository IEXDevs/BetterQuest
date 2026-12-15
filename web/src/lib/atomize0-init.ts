import { initAtomize0, trackAtomizeFeature } from './atomize0';

let started = false;

export function startBetterQuestTelemetry(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  initAtomize0({ app: 'betterquest' });

  document.addEventListener(
    'click',
    (e) => {
      const target = (e.target as HTMLElement | null)?.closest('a, button');
      if (!target) return;
      const href = target.getAttribute('href') || '';
      const text = (target.getAttribute('aria-label') || target.textContent || '').trim();
      if (/chromewebstore\.google\.com|install|add to chrome/i.test(`${href} ${text}`)) {
        trackAtomizeFeature({ eventName: 'install_cta_click', category: 'conversion', label: text.slice(0, 60) || 'chrome_store' });
      } else if (/slides|classic|dark mode|calendar|streak/i.test(text)) {
        trackAtomizeFeature({ eventName: 'demo_interaction', category: 'demo', label: text.slice(0, 60) });
      }
    },
    { passive: true },
  );
}
