import type { EmailReminderMode, LocalState } from '../../shared/models';
import { BETTERQUEST_SITE_ORIGIN } from '../../shared/site';
import { pendingEmailItems, type PendingEmailItem } from './pending';

export interface ReminderSyncPayload {
  token: string;
  email: string;
  mode: EmailReminderMode;
  pending: PendingEmailItem[];
}

interface SyncMarker { token: string; email: string }

export interface ReminderSyncDeps {
  fetchFn?: typeof fetch;
  getMarker?: () => Promise<SyncMarker | null>;
  setMarker?: (marker: SyncMarker | null) => Promise<void>;
}

const MARKER_KEY = 'betterquest.email-sync.v1';

async function chromeMarker(): Promise<SyncMarker | null> {
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return memoryMarker;
    const stored = await chrome.storage.local.get(MARKER_KEY);
    const value = stored?.[MARKER_KEY] as SyncMarker | undefined;
    return value && typeof value.token === 'string' && typeof value.email === 'string' ? value : null;
  } catch { return memoryMarker; }
}

async function writeChromeMarker(marker: SyncMarker | null): Promise<void> {
  memoryMarker = marker;
  try {
    if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
    if (marker) await chrome.storage.local.set({ [MARKER_KEY]: marker });
    else await chrome.storage.local.remove(MARKER_KEY);
  } catch { /* the in-memory copy above still covers this session */ }
}

let memoryMarker: SyncMarker | null = null;
let syncChain: Promise<unknown> = Promise.resolve();

export function buildReminderSyncPayload(state: LocalState): ReminderSyncPayload | null {
  const preferences = state.preferences.emailReminders;
  if (!preferences) return null;
  return { token: preferences.token, email: preferences.email, mode: preferences.mode, pending: pendingEmailItems(state) };
}

async function postJson(fetchFn: typeof fetch, path: string, body: unknown): Promise<boolean> {
  try {
    const response = await fetchFn(`${BETTERQUEST_SITE_ORIGIN}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch { return false; }
}

/** Send the current pending list to the reminder worker, or delete the
 *  subscription when reminders were turned off. Serialized so rapid cache
 *  writes cannot race an older list over a newer one. */
export function syncEmailReminders(state: LocalState, deps: ReminderSyncDeps = {}): Promise<boolean> {
  const run = async (): Promise<boolean> => {
    const fetchFn = deps.fetchFn ?? fetch;
    const getMarker = deps.getMarker ?? chromeMarker;
    const setMarker = deps.setMarker ?? writeChromeMarker;
    const payload = buildReminderSyncPayload(state);
    if (payload) {
      const ok = await postJson(fetchFn, '/__reminders/sync', payload);
      if (ok) await setMarker({ token: payload.token, email: payload.email });
      return ok;
    }
    const marker = await getMarker();
    if (!marker) return true;
    const ok = await postJson(fetchFn, '/__reminders/unsubscribe', { token: marker.token });
    if (ok) await setMarker(null);
    return ok;
  };
  syncChain = syncChain.then(run, run);
  return syncChain.then(() => true, () => false);
}
