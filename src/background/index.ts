import { isPing, isStudentPage, QUEST_ORIGIN, type Pong } from '../shared/messages';
import { isCommand } from '../storage/commands';
import { chromeBackend, LocalRepository } from '../storage/repository';
import { emailAddress, isSyncedPreferences, object } from '../shared/validation';
import { BETTERQUEST_SITE_ORIGIN, INSTALL_THANK_YOU_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL, UNINSTALL_CONFIRMATION_URL } from '../shared/site';
import { syncEmailReminders } from '../features/email-reminders/sync';
import { pushGoogleCalendar } from '../features/google-calendar/sync';
import { syncedPreferencesFrom, type LocalState } from '../shared/models';

const access = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const repository = new LocalRepository(chromeBackend());
const subscribers = new Set<chrome.runtime.Port>();
const SCAN_TIMEOUT_MS = 45_000;
const SCAN_POLL_MS = 400;

chrome.action.onClicked.addListener(() => {
  void chrome.tabs.create({ url: QUEST_ORIGIN + '/student/' }).catch(() => undefined);
});

chrome.runtime.onInstalled.addListener(details => {
  if (details.reason !== 'install') return;
  void chrome.tabs.create({ url: INSTALL_THANK_YOU_URL, active: true }).catch(() => undefined);
});

// Re-sync the pending list on browser start so a subscription turned on (or
// homework changed) while a sync failed is not lost. Signed-in preferences
// are pulled down first, then the local copy is pushed back up if it moved.
chrome.runtime.onStartup?.addListener(() => {
  void access.then(async () => {
    await pullSyncedPreferences().catch(() => undefined);
    const state = await repository.execute({ kind: 'state:read' });
    await syncEmailReminders(state).catch(() => undefined);
    await syncCalendarFromState(state);
    void pushSyncedPreferences(state).catch(() => undefined);
  }).catch(() => undefined);
});

try {
  chrome.runtime.setUninstallURL(UNINSTALL_CONFIRMATION_URL, () => {
    void chrome.runtime.lastError;
  });
} catch { /* Lifecycle setup must not interrupt command handling. */ }

// Magic-link sign-in landing page hands its GoTrue tokens to the extension
// session (validated against GoTrue before anything is stored).
chrome.runtime.onMessageExternal.addListener((message: unknown, sender, reply) => {
  if (!object(message) || message.type !== 'betterquest:easyaccess:session' || !sender.url) return;
  try {
    const url = new URL(sender.url);
    if (url.origin !== BETTERQUEST_SITE_ORIGIN || !url.pathname.startsWith('/__easyaccess/confirm')) return;
  } catch { return; }
  const accessToken = typeof message.accessToken === 'string' ? message.accessToken : '';
  const refreshToken = typeof message.refreshToken === 'string' ? message.refreshToken : null;
  if (!accessToken) { reply({ ok: false }); return; }
  void access.then(async () => {
    const ok = await completeEasyAccessSignIn({
      accessToken,
      refreshToken,
      expiresIn: typeof message.expiresIn === 'number' && message.expiresIn > 0 ? message.expiresIn : 3600,
      providerRefreshToken: typeof message.providerRefreshToken === 'string' ? message.providerRefreshToken : null,
      providerAccessToken: typeof message.providerAccessToken === 'string' ? message.providerAccessToken : null,
    });
    reply({ ok });
  }).catch(() => reply({ ok: false }));
  return true;
});

// The install page may read one boolean. Never forward web messages to the
// Quest command handler or expose course data outside the extension.
chrome.runtime.onMessageExternal.addListener((message: unknown, sender, reply) => {
  if (message !== 'betterquest:toolbar' || sender.id || sender.frameId !== 0 || !sender.url) return;
  const url = new URL(sender.url);
  if (url.origin + url.pathname.replace(/\/$/, '') !== INSTALL_THANK_YOU_URL) return;
  chrome.action.getUserSettings().then(
    settings => reply({ pinned: settings.isOnToolbar ?? null }),
    () => reply({ pinned: null }),
  );
  return true;
});

chrome.runtime.onConnect.addListener(port => {
  if (port.name !== 'betterquest:changes' || port.sender?.id !== chrome.runtime.id ||
    !port.sender.url || !isStudentPage(port.sender.url)) { port.disconnect(); return; }
  subscribers.add(port);
  port.onDisconnect.addListener(() => {
    subscribers.delete(port);
    void chrome.runtime.lastError;
  });
});

function isSyncCourseMessage(value: unknown): value is { type: 'betterquest:sync-course'; courseId: string; url: string } {
  return object(value)
    && value.type === 'betterquest:sync-course'
    && typeof value.courseId === 'string'
    && value.courseId.length > 0
    && value.courseId.length <= 4000
    && typeof value.url === 'string'
    && value.url.length <= 4000;
}

function isCourseShowUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const isShow = url.pathname === '/student/courses/show' && /^\d+$/.test(url.searchParams.get('course') || '');
    const isShowPath = /^\/student\/courses\/show\/\d+$/.test(url.pathname);
    return url.origin === QUEST_ORIGIN && (isShow || isShowPath);
  } catch {
    return false;
  }
}

function sleep(ms: number) {
  return new Promise<void>(resolve => setTimeout(resolve, ms));
}

async function waitForCourseScan(courseId: string, startedAt: string, timeoutMs: number): Promise<boolean> {
  const started = Date.parse(startedAt);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const state = await repository.execute({ kind: 'state:read' });
    const fresh = state.cache.pages.some(page =>
      Boolean(page.scannedCourseIds?.includes(courseId))
      && Date.parse(page.observedAt) >= started);
    if (fresh) return true;
    await sleep(SCAN_POLL_MS);
  }
  return false;
}

async function syncCourseTab(courseId: string, url: string): Promise<'ok' | 'timeout' | 'error'> {
  if (!isCourseShowUrl(url)) return 'error';
  const startedAt = new Date().toISOString();
  await repository.execute({ kind: 'assignments:refresh', requestedAt: startedAt });
  for (const port of subscribers) {
    try { port.postMessage({ type: 'betterquest:changed' }); } catch { subscribers.delete(port); }
  }

  let tabId: number | undefined;
  try {
    const tab = await chrome.tabs.create({ url, active: false });
    tabId = tab.id;
    if (tabId === undefined) return 'error';
    const ok = await waitForCourseScan(courseId, startedAt, SCAN_TIMEOUT_MS);
    return ok ? 'ok' : 'timeout';
  } catch {
    return 'error';
  } finally {
    if (tabId !== undefined) {
      try { await chrome.tabs.remove(tabId); } catch { /* Tab may already be closed. */ }
    }
  }
}

/* ------------------------------------------------------------------ */
/* EasyAccess account: session tokens stay in this worker's storage.   */
/* Pages only send intents (send code, verify, status, sign out) and   */
/* only learn signed-in-or-not plus the account email.                 */
/* ------------------------------------------------------------------ */

const EASYACCESS_SESSION_KEY = 'betterquest.easyaccess.v1';
const EASYACCESS_PREFS_SIG_KEY = 'betterquest.easyaccess.prefs-sig';

interface EasyAccessSession {
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string;
  email: string;
  userId: string;
}

async function getEasyAccessSession(): Promise<EasyAccessSession | null> {
  try {
    const stored = await chrome.storage.local.get(EASYACCESS_SESSION_KEY);
    const value = stored?.[EASYACCESS_SESSION_KEY] as EasyAccessSession | undefined;
    return value && typeof value.accessToken === 'string' && typeof value.email === 'string' ? value : null;
  } catch { return null; }
}

async function setEasyAccessSession(session: EasyAccessSession | null): Promise<void> {
  try {
    if (session) await chrome.storage.local.set({ [EASYACCESS_SESSION_KEY]: session });
    else await chrome.storage.local.remove(EASYACCESS_SESSION_KEY);
  } catch { /* next sign-in rewrites it */ }
}

async function workerEasyAccess(path: string, init: RequestInit): Promise<Response> {
  return fetch(`${BETTERQUEST_SITE_ORIGIN}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(15_000),
  });
}

async function refreshEasyAccessSession(session: EasyAccessSession): Promise<EasyAccessSession | null> {
  if (!session.refreshToken) return null;
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: SUPABASE_PUBLISHABLE_KEY },
      body: JSON.stringify({ refresh_token: session.refreshToken }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) { await setEasyAccessSession(null); return null; }
    const payload = await response.json() as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown };
    if (typeof payload.access_token !== 'string') return null;
    const expiresIn = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600;
    const next: EasyAccessSession = {
      ...session,
      accessToken: payload.access_token,
      refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : session.refreshToken,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
    };
    await setEasyAccessSession(next);
    return next;
  } catch { return null; }
}

async function validEasyAccessToken(): Promise<string | null> {
  const session = await getEasyAccessSession();
  if (!session) return null;
  if (Date.parse(session.expiresAt) > Date.now() + 60_000) return session.accessToken;
  const refreshed = await refreshEasyAccessSession(session);
  return refreshed?.accessToken ?? null;
}

let prefsPushTimer: ReturnType<typeof setTimeout> | undefined;

function scheduleSyncedPreferencesPush(state: LocalState): void {
  if (prefsPushTimer) clearTimeout(prefsPushTimer);
  prefsPushTimer = setTimeout(() => {
    prefsPushTimer = undefined;
    void pushSyncedPreferences(state).catch(() => undefined);
  }, 600);
}

async function pushSyncedPreferences(state: LocalState): Promise<boolean> {
  const token = await validEasyAccessToken();
  if (!token) return false;
  const prefs = syncedPreferencesFrom(state.preferences);
  const signature = JSON.stringify(prefs);
  try {
    const marker = (await chrome.storage.local.get(EASYACCESS_PREFS_SIG_KEY))?.[EASYACCESS_PREFS_SIG_KEY];
    if (marker === signature) return true;
  } catch { /* push anyway */ }
  try {
    const response = await workerEasyAccess('/__easyaccess/preferences', {
      method: 'PUT',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ prefs }),
    });
    if (response.status === 401) { await setEasyAccessSession(null); return false; }
    if (response.ok) {
      try { await chrome.storage.local.set({ [EASYACCESS_PREFS_SIG_KEY]: signature }); } catch { /* next change pushes again */ }
      return true;
    }
  } catch { /* offline — the next change or startup retries */ }
  return false;
}

async function pullSyncedPreferences(): Promise<boolean> {
  const token = await validEasyAccessToken();
  if (!token) return false;
  try {
    const response = await workerEasyAccess('/__easyaccess/preferences', {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.status === 401) { await setEasyAccessSession(null); return false; }
    if (!response.ok) return false;
    const payload = await response.json() as { prefs?: unknown };
    if (!isSyncedPreferences(payload.prefs)) return false;
    const state = await repository.execute({ kind: 'preferences:apply-synced', preferences: payload.prefs });
    try {
      await chrome.storage.local.set({ [EASYACCESS_PREFS_SIG_KEY]: JSON.stringify(syncedPreferencesFrom(state.preferences)) });
    } catch { /* a duplicate push is harmless */ }
    await syncEmailReminders(state).catch(() => undefined);
    await syncCalendarFromState(state);
    return true;
  } catch { return false; }
}

/** Validates tokens against GoTrue, stores the session, pulls synced
 *  preferences, and auto-connects Google Calendar when provider tokens
 *  arrived with a Google sign-in. */
async function completeEasyAccessSignIn(tokens: {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  providerRefreshToken?: string | null;
  providerAccessToken?: string | null;
}): Promise<boolean> {
  const response = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { authorization: `Bearer ${tokens.accessToken}`, apikey: SUPABASE_PUBLISHABLE_KEY },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (!response?.ok) return false;
  const user = await response.json().catch(() => ({})) as { id?: unknown; email?: unknown };
  if (typeof user.id !== 'string' || typeof user.email !== 'string') return false;
  await setEasyAccessSession({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresAt: new Date(Date.now() + tokens.expiresIn * 1000).toISOString(),
    email: user.email,
    userId: user.id,
  });
  await pullSyncedPreferences().catch(() => undefined);
  if (tokens.providerRefreshToken) {
    try {
      const connected = await workerEasyAccess('/__calendar/connect-with-refresh', {
        method: 'POST',
        headers: { authorization: `Bearer ${tokens.accessToken}` },
        body: JSON.stringify({ refreshToken: tokens.providerRefreshToken, accessToken: tokens.providerAccessToken ?? null }),
      });
      if (connected.ok) {
        const state = await repository.execute({ kind: 'state:read' });
        await syncCalendarFromState(state);
      }
    } catch { /* sign-in still succeeded; the connect button remains in settings */ }
  }
  return true;
}

/** Polls for the session the OAuth callback parked under our device code. */
async function pollDeviceSession(deviceCode: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    await sleep(2500);
    try {
      const response = await workerEasyAccess('/__easyaccess/session-poll', {
        method: 'POST',
        body: JSON.stringify({ deviceCode }),
      });
      if (!response.ok) return;
      const payload = await response.json().catch(() => ({})) as {
        pending?: unknown; accessToken?: unknown; refreshToken?: unknown; expiresIn?: unknown;
        providerRefreshToken?: unknown; providerAccessToken?: unknown;
      };
      if (payload.pending === true || typeof payload.accessToken !== 'string') continue;
      await completeEasyAccessSignIn({
        accessToken: payload.accessToken,
        refreshToken: typeof payload.refreshToken === 'string' ? payload.refreshToken : null,
        expiresIn: typeof payload.expiresIn === 'number' && payload.expiresIn > 0 ? payload.expiresIn : 3600,
        providerRefreshToken: typeof payload.providerRefreshToken === 'string' ? payload.providerRefreshToken : null,
        providerAccessToken: typeof payload.providerAccessToken === 'string' ? payload.providerAccessToken : null,
      });
      return;
    } catch { /* keep polling until the window passes */ }
  }
}

async function syncCalendarFromState(state: LocalState): Promise<void> {
  try {
    const token = await validEasyAccessToken();
    if (token) await pushGoogleCalendar(state, token);
  } catch { /* next cache change or startup retries */ }
}

type EasyAccessMessage =
  | { type: 'betterquest:easyaccess:status' }
  | { type: 'betterquest:easyaccess:otp'; email: string }
  | { type: 'betterquest:easyaccess:verify'; email: string; code: string }
  | { type: 'betterquest:easyaccess:oauth'; provider: string }
  | { type: 'betterquest:easyaccess:signout' }
  | { type: 'betterquest:easyaccess:pull' };

function asEasyAccessMessage(value: unknown): EasyAccessMessage | null {
  if (!object(value) || typeof value.type !== 'string' || !value.type.startsWith('betterquest:easyaccess:')) return null;
  switch (value.type) {
    case 'betterquest:easyaccess:status': return { type: value.type };
    case 'betterquest:easyaccess:signout': return { type: value.type };
    case 'betterquest:easyaccess:pull': return { type: value.type };
    case 'betterquest:easyaccess:otp':
      return typeof value.email === 'string' && emailAddress(value.email) ? { type: value.type, email: value.email } : null;
    case 'betterquest:easyaccess:verify':
      return typeof value.email === 'string' && emailAddress(value.email) && typeof value.code === 'string' && /^\d{4,10}$/.test(value.code)
        ? { type: value.type, email: value.email, code: value.code } : null;
    case 'betterquest:easyaccess:oauth':
      return value.provider === 'google' ? { type: value.type, provider: value.provider } : null;
    default: return null;
  }
}

async function handleEasyAccessMessage(message: EasyAccessMessage): Promise<Record<string, unknown>> {
  switch (message.type) {
    case 'betterquest:easyaccess:status': {
      const session = await getEasyAccessSession();
      return session ? { signedIn: true, email: session.email } : { signedIn: false, email: null };
    }
    case 'betterquest:easyaccess:signout': {
      await setEasyAccessSession(null);
      try { await chrome.storage.local.remove(EASYACCESS_PREFS_SIG_KEY); } catch { /* ignore */ }
      return { ok: true };
    }
    case 'betterquest:easyaccess:pull':
      return { ok: await pullSyncedPreferences() };
    case 'betterquest:easyaccess:oauth': {
      try {
        const deviceCode = [...crypto.getRandomValues(new Uint8Array(24))].map(byte => byte.toString(16).padStart(2, '0')).join('');
        const response = await workerEasyAccess('/__easyaccess/oauth-url', {
          method: 'POST',
          body: JSON.stringify({ provider: message.provider, deviceCode }),
        });
        const payload = await response.json().catch(() => ({})) as { url?: unknown; error?: unknown };
        if (!response.ok || typeof payload.url !== 'string') {
          return { ok: false, error: 'Could not start Google sign-in. Try again.' };
        }
        await chrome.tabs.create({ url: payload.url, active: true });
        void pollDeviceSession(deviceCode);
        return { ok: true };
      } catch { return { ok: false, error: 'Could not start Google sign-in. Try again.' }; }
    }
    case 'betterquest:easyaccess:otp': {
      try {
        const response = await workerEasyAccess('/__easyaccess/otp', {
          method: 'POST',
          body: JSON.stringify({ email: message.email }),
        });
        if (response.ok) return { ok: true };
        const payload = await response.json().catch(() => ({})) as { error?: unknown };
        return {
          ok: false,
          error: payload.error === 'rate_limited'
            ? 'Too many codes requested. Wait a few minutes, then try again.'
            : 'Could not send the code. Try again.',
        };
      } catch { return { ok: false, error: 'Could not send the code. Try again.' }; }
    }
    case 'betterquest:easyaccess:verify': {
      try {
        const response = await workerEasyAccess('/__easyaccess/verify', {
          method: 'POST',
          body: JSON.stringify({ email: message.email, code: message.code }),
        });
        const payload = await response.json().catch(() => ({})) as {
          ok?: unknown; accessToken?: unknown; refreshToken?: unknown; expiresAt?: unknown; userId?: unknown; email?: unknown; error?: unknown;
        };
        if (!response.ok || payload.ok !== true || typeof payload.accessToken !== 'string' || typeof payload.userId !== 'string') {
          return {
            ok: false,
            error: payload.error === 'invalid_code'
              ? 'That code didn’t match. Check your email for the newest code and try again.'
              : 'Couldn’t verify the code. Check your connection and try again.',
          };
        }
        const session: EasyAccessSession = {
          accessToken: payload.accessToken,
          refreshToken: typeof payload.refreshToken === 'string' ? payload.refreshToken : null,
          expiresAt: typeof payload.expiresAt === 'string' ? payload.expiresAt : new Date(Date.now() + 3_600_000).toISOString(),
          email: typeof payload.email === 'string' ? payload.email : message.email,
          userId: payload.userId,
        };
        await setEasyAccessSession(session);
        await pullSyncedPreferences().catch(() => undefined);
        return { ok: true, email: session.email };
      } catch { return { ok: false, error: 'Could not verify the code. Try again.' }; }
    }
  }
}

chrome.runtime.onMessage.addListener((message: unknown, sender, reply) => {
  if (sender.id !== chrome.runtime.id ||
    !sender.url || !isStudentPage(sender.url)) return;

  if (isPing(message)) {
    const response: Pong = { type: 'betterquest:pong', version: chrome.runtime.getManifest().version };
    reply(response);
    return;
  }

  if (isSyncCourseMessage(message)) {
    void access.then(() => syncCourseTab(message.courseId, message.url)).then(
      result => reply({ ok: true, result }),
      () => reply({ ok: false, error: 'Course sync failed.', result: 'error' }),
    );
    return true;
  }

  if (object(message) && typeof message.type === 'string' && message.type.startsWith('betterquest:gcal:')) {
    void access.then(async (): Promise<Record<string, unknown>> => {
      const token = await validEasyAccessToken();
      if (!token) return { ok: false, connected: false, error: 'Sign in with IEX first, then connect Google Calendar.' };
      if (message.type === 'betterquest:gcal:connect') {
        const response = await workerEasyAccess('/__calendar/authorize-url', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
        const payload = await response.json().catch(() => ({})) as { url?: unknown; error?: unknown };
        if (!response.ok || typeof payload.url !== 'string') {
          return { ok: false, error: payload.error === 'calendar_not_configured' ? 'Google Calendar is not configured yet.' : 'Could not start Google sign-in. Try again.' };
        }
        await chrome.tabs.create({ url: payload.url, active: true });
        return { ok: true };
      }
      if (message.type === 'betterquest:gcal:status') {
        const response = await workerEasyAccess('/__calendar/status', { method: 'GET', headers: { authorization: `Bearer ${token}` } });
        const payload = await response.json().catch(() => ({})) as { connected?: unknown; calendarId?: unknown };
        return { ok: response.ok, connected: payload.connected === true, calendarId: typeof payload.calendarId === 'string' ? payload.calendarId : null };
      }
      if (message.type === 'betterquest:gcal:disconnect') {
        const response = await workerEasyAccess('/__calendar/disconnect', { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: '{}' });
        return { ok: response.ok };
      }
      return { ok: false };
    }).then(result => reply(result), () => reply({ ok: false, error: 'Google Calendar is unavailable right now.' }));
    return true;
  }

  const easyAccessMessage = asEasyAccessMessage(message);
  if (easyAccessMessage) {
    void access.then(() => handleEasyAccessMessage(easyAccessMessage)).then(
      result => reply(result),
      () => reply({ ok: false, error: 'EasyAccess is unavailable right now.' }),
    );
    return true;
  }

  if (!object(message) || message.type !== 'betterquest:command') return;
  if (!isCommand(message.command)) { reply({ ok: false, error: 'Invalid BetterQuest command.' }); return; }
  const command = message.command;
  void access.then(() => repository.execute(command)).then(
    state => {
      reply({ ok: true, state });
      if (command.kind !== 'state:read') for (const port of subscribers) {
        try { port.postMessage({ type: 'betterquest:changed' }); } catch { subscribers.delete(port); }
      }
      // Opt-in email reminders follow the same local state: cache, completion,
      // progress, and preference changes re-sync the pending list (or delete
      // the subscription when reminders were turned off).
      if (command.kind === 'assignments:cache' || command.kind === 'assignment:completion:set' ||
        command.kind === 'assignment:progress:set' || command.kind === 'email-reminders:set' || command.kind === 'email-reminders:skip') {
        void syncEmailReminders(state).catch(() => undefined);
      }
      if (command.kind === 'assignments:cache' || command.kind === 'assignment:completion:set' ||
        command.kind === 'assignment:progress:set') {
        void syncCalendarFromState(state);
      }
      if (command.kind === 'feature:set' || command.kind === 'theme:set' ||
        command.kind === 'email-reminders:set' || command.kind === 'email-reminders:skip') {
        scheduleSyncedPreferencesPush(state);
      }
    },
    error => reply({ ok: false, error: error instanceof Error ? error.message : 'Local storage failed.' }),
  );
  return true;
});
