import { object, timestamp } from '../src/shared/validation';
import { easyAccessConfig, type EasyAccessEnv } from './easyaccess';

/**
 * Google Calendar connection for signed-in EasyAccess users.
 *
 * Mirrors UTMAX's pattern: Supabase GoTrue brokers the Google PKCE flow, the
 * provider refresh token is encrypted at rest in KV, and Google access
 * tokens are minted server-side with the shared IEXDevs Google OAuth client.
 * One secondary calendar named "BetterQuest" is created per user and kept in
 * sync with every cached assignment (pending normal, completed marked ✓).
 * This Worker is the only place Google tokens exist.
 */
export interface CalendarEnv extends EasyAccessEnv {
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  TURNSTILE_SECRET_KEY?: string;
}

export interface CalendarSyncItem {
  id: string;
  title: string;
  courseTitle: string;
  deadlineIso: string | null;
  timeZone: string | null;
  completed: boolean;
  url: string;
}

interface CalendarRecord {
  refreshTokenEnc: string;
  calendarId: string | null;
  events: Record<string, { eventId: string; hash: string }>;
  updatedAt: string;
}

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const GOOGLE_API = 'https://www.googleapis.com/calendar/v3';
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
const CALENDAR_NAME = 'BetterQuest';
const TOKEN_CONTEXT = 'betterquest-google-calendar-refresh-token';

const calendarKey = (userId: string) => `gcal:${userId}`;
const aliasKey = (userId: string) => `gcal-alias:${userId}`;
const stateKey = (state: string) => `gstate:${state}`;

const attempts = new Map<string, { count: number; resetAt: number }>();
function rateLimited(request: Request): boolean {
  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || current.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  if (current.count >= 30) return true;
  current.count += 1;
  return false;
}

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function page(message: string): Response {
  return new Response(
    `<!doctype html><title>Google Calendar | BetterQuest</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:20px">BetterQuest</h1><p>${message}</p></body>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } },
  );
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/').padEnd(Math.ceil(value.length / 4) * 4, '=');
  const binary = atob(padded);
  return Uint8Array.from(binary, char => char.charCodeAt(0)) as Uint8Array<ArrayBuffer>;
}

async function encryptionKey(env: CalendarEnv): Promise<CryptoKey> {
  const material = env.TURNSTILE_SECRET_KEY?.trim() || env.GOOGLE_CLIENT_SECRET?.trim() || '';
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`betterquest:${TOKEN_CONTEXT}:${material}`));
  return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

async function encryptRefreshToken(env: CalendarEnv, token: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(env), new TextEncoder().encode(token));
  return `v1.${base64url(iv)}.${base64url(new Uint8Array(cipher))}`;
}

async function decryptRefreshToken(env: CalendarEnv, encoded: string): Promise<string | null> {
  try {
    const [version, ivText, cipherText, extra] = encoded.split('.');
    if (extra !== undefined || version !== 'v1' || !ivText || !cipherText) return null;
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64url(ivText) },
      await encryptionKey(env),
      fromBase64url(cipherText),
    );
    return new TextDecoder().decode(plain);
  } catch { return null; }
}

async function requireUser(request: Request, env: CalendarEnv, fetchImpl: typeof fetch): Promise<{ id: string; email: string } | null> {
  const header = request.headers.get('authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
  if (!token) return null;
  try {
    const { url, publishableKey } = easyAccessConfig(env);
    const response = await fetchImpl(`${url}/auth/v1/user`, {
      headers: { authorization: `Bearer ${token}`, apikey: publishableKey },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) return null;
    const payload = await response.json().catch(() => ({})) as { id?: unknown; email?: unknown };
    return typeof payload.id === 'string' && payload.id
      ? { id: payload.id, email: typeof payload.email === 'string' ? payload.email : '' }
      : null;
  } catch { return null; }
}

/** The Google account may resolve to a different GoTrue user than the one
 *  that started the flow; an alias record bridges the two. */
async function resolveCalendarUserId(env: CalendarEnv, userId: string): Promise<string> {
  if (!env.REMINDERS) return userId;
  const aliased = await env.REMINDERS.get(aliasKey(userId));
  return aliased || userId;
}

async function readRecord(env: CalendarEnv, userId: string): Promise<CalendarRecord | null> {
  if (!env.REMINDERS) return null;
  const raw = await env.REMINDERS.get(calendarKey(userId));
  if (!raw) return null;
  try { return JSON.parse(raw) as CalendarRecord; } catch { return null; }
}

async function resolveRecord(env: CalendarEnv, userId: string): Promise<{ userId: string; record: CalendarRecord } | null> {
  const resolved = await resolveCalendarUserId(env, userId);
  const record = await readRecord(env, resolved);
  return record ? { userId: resolved, record } : null;
}

async function writeRecord(env: CalendarEnv, userId: string, record: CalendarRecord): Promise<void> {
  await env.REMINDERS!.put(calendarKey(userId), JSON.stringify(record));
}

function googleConfigured(env: CalendarEnv): boolean {
  return Boolean(env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim());
}

const accessCache = new Map<string, { token: string; expiresAt: number }>();

async function googleAccessToken(env: CalendarEnv, userId: string, record: CalendarRecord, fetchImpl: typeof fetch): Promise<string> {
  const cached = accessCache.get(userId);
  if (cached && cached.expiresAt > Date.now() + 30_000) return cached.token;
  const refreshToken = await decryptRefreshToken(env, record.refreshTokenEnc);
  if (!refreshToken) throw new Error('reconnect_required');
  const response = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID!.trim(),
      client_secret: env.GOOGLE_CLIENT_SECRET!.trim(),
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json().catch(() => ({})) as { access_token?: unknown; expires_in?: unknown; error?: unknown };
  if (!response.ok || typeof payload.access_token !== 'string') {
    if (payload.error === 'invalid_grant') throw new Error('reconnect_required');
    throw new Error('upstream_failed');
  }
  const expiresIn = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600;
  accessCache.set(userId, { token: payload.access_token, expiresAt: Date.now() + expiresIn * 1000 });
  return payload.access_token;
}

async function googleApi(
  _env: CalendarEnv,
  accessToken: string,
  method: string,
  path: string,
  body: unknown,
  fetchImpl: typeof fetch,
): Promise<{ status: number; json: Record<string, unknown> }> {
  const response = await fetchImpl(`${GOOGLE_API}${path}`, {
    method,
    headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { status: response.status, json: payload };
}

async function ensureCalendar(
  env: CalendarEnv,
  userId: string,
  record: CalendarRecord,
  accessToken: string,
  fetchImpl: typeof fetch,
): Promise<string> {
  if (record.calendarId) return record.calendarId;
  const created = await googleApi(env, accessToken, 'POST', '/calendars/', {
    summary: CALENDAR_NAME,
    description: 'Homework deadlines synced from BetterQuest.',
    timeZone: 'America/Chicago',
  }, fetchImpl);
  const id = created.json.id;
  if (created.status < 200 || created.status >= 300 || typeof id !== 'string' || !id) {
    throw new Error('upstream_failed');
  }
  record.calendarId = id;
  record.updatedAt = new Date().toISOString();
  await writeRecord(env, userId, record);
  return id;
}

export function validCalendarItems(value: unknown): value is CalendarSyncItem[] {
  if (!Array.isArray(value) || value.length > 500) return false;
  return value.every(item =>
    object(item) &&
    typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 6000 &&
    typeof item.title === 'string' && item.title.trim().length > 0 && item.title.length <= 500 &&
    typeof item.courseTitle === 'string' && item.courseTitle.length <= 500 &&
    (item.deadlineIso === null || timestamp(item.deadlineIso)) &&
    (item.timeZone === null || (typeof item.timeZone === 'string' && item.timeZone.length <= 100)) &&
    typeof item.completed === 'boolean' &&
    typeof item.url === 'string' && item.url.length <= 2000);
}

function eventPayload(item: CalendarSyncItem): { summary: string; description: string; start: { dateTime: string; timeZone: string }; end: { dateTime: string; timeZone: string } } | null {
  if (!item.deadlineIso) return null;
  const start = new Date(item.deadlineIso);
  if (!Number.isFinite(start.getTime())) return null;
  const end = new Date(start.getTime() + 30 * 60_000);
  const timeZone = item.timeZone || 'America/Chicago';
  return {
    summary: item.completed ? `✓ ${item.title}` : item.title,
    description: [item.courseTitle, item.completed ? 'Completed in BetterQuest.' : null, item.url].filter(Boolean).join('\n'),
    start: { dateTime: start.toISOString(), timeZone },
    end: { dateTime: end.toISOString(), timeZone },
  };
}

export async function handleCalendarAuthorizeUrl(request: Request, env: CalendarEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (!googleConfigured(env)) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  const user = await requireUser(request, env, fetchImpl);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);

  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64url(new Uint8Array(digest));
  const state = crypto.randomUUID();
  await env.REMINDERS.put(stateKey(state), JSON.stringify({ userId: user.id, verifier }), { expirationTtl: 600 });

  const { url, publishableKey } = easyAccessConfig(env);
  const origin = new URL(request.url).origin;
  const authorize = new URL(`${url}/auth/v1/authorize`);
  authorize.searchParams.set('provider', 'google');
  authorize.searchParams.set('redirect_to', `${origin}/__calendar/callback?flow=${state}`);
  authorize.searchParams.set('code_challenge', challenge);
  authorize.searchParams.set('code_challenge_method', 's256');
  authorize.searchParams.set('apikey', publishableKey);
  authorize.searchParams.set('scopes', CALENDAR_SCOPE);
  authorize.searchParams.set('access_type', 'offline');
  authorize.searchParams.set('prompt', 'consent');
  return json({ ok: true, url: authorize.href });
}

export async function handleCalendarCallback(request: Request, env: CalendarEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.REMINDERS || !googleConfigured(env)) return page('Google Calendar is not configured yet. You can close this tab.');
  if (rateLimited(request)) return page('Too many attempts. You can close this tab and try again later.');
  const params = new URL(request.url).searchParams;
  const code = params.get('code');
  const flow = params.get('flow');
  if (!code || !flow) return page('This connection link is incomplete. Start again from BetterQuest settings.');
  const rawState = await env.REMINDERS.get(stateKey(flow));
  if (!rawState) return page('This connection link expired. Start again from BetterQuest settings.');
  await env.REMINDERS.delete(stateKey(flow));
  let state: { userId?: unknown; verifier?: unknown };
  try { state = JSON.parse(rawState) as typeof state; } catch { return page('This connection link is invalid. Start again from BetterQuest settings.'); }
  if (typeof state.userId !== 'string' || typeof state.verifier !== 'string') return page('This connection link is invalid. Start again from BetterQuest settings.');

  let exchanged: { userId: string; refreshToken: string | null; accessToken: string | null };
  try {
    const { url, publishableKey } = easyAccessConfig(env);
    const response = await fetchImpl(`${url}/auth/v1/token?grant_type=pkce`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: publishableKey },
      body: JSON.stringify({ auth_code: code, code_verifier: state.verifier }),
      signal: AbortSignal.timeout(15_000),
    });
    const payload = await response.json().catch(() => ({})) as {
      user?: { id?: unknown }; provider_refresh_token?: unknown; provider_token?: unknown;
    };
    if (!response.ok || typeof payload.user?.id !== 'string') return page('Google sign-in did not complete. Start again from BetterQuest settings.');
    exchanged = {
      userId: payload.user.id,
      refreshToken: typeof payload.provider_refresh_token === 'string' && payload.provider_refresh_token ? payload.provider_refresh_token : null,
      accessToken: typeof payload.provider_token === 'string' && payload.provider_token ? payload.provider_token : null,
    };
  } catch {
    return page('Google sign-in could not be completed. Start again from BetterQuest settings.');
  }

  const existing = await readRecord(env, exchanged.userId);
  const refreshToken = exchanged.refreshToken ?? (existing ? await decryptRefreshToken(env, existing.refreshTokenEnc) : null);
  if (!refreshToken) return page('Google did not return calendar access. Start again from BetterQuest settings and make sure calendar access is ticked.');
  if (exchanged.userId !== state.userId) {
    await env.REMINDERS.put(aliasKey(state.userId), exchanged.userId);
  }
  try {
    await storeCalendarConnection(env, exchanged.userId, refreshToken, exchanged.accessToken, fetchImpl);
  } catch {
    return page('Connected, but creating the BetterQuest calendar failed. Open BetterQuest and try syncing again — you can close this tab.');
  }
  return page('Google Calendar connected. Your BetterQuest calendar is syncing — you can close this tab.');
}

/** Encrypts the provider refresh token, creates the BetterQuest calendar if
 *  needed, and stores the connection. Shared by the connect flow and by
 *  Google sign-in auto-connect. */
export async function storeCalendarConnection(
  env: CalendarEnv,
  userId: string,
  refreshToken: string,
  accessToken: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<CalendarRecord> {
  const existing = await readRecord(env, userId);
  const record: CalendarRecord = {
    refreshTokenEnc: await encryptRefreshToken(env, refreshToken),
    calendarId: existing?.calendarId ?? null,
    events: existing?.events ?? {},
    updatedAt: new Date().toISOString(),
  };
  await writeRecord(env, userId, record);
  if (accessToken) {
    accessCache.set(userId, { token: accessToken, expiresAt: Date.now() + 3_300_000 });
  }
  const token = await googleAccessToken(env, userId, record, fetchImpl);
  await ensureCalendar(env, userId, record, token, fetchImpl);
  return record;
}

/** Auto-connect after Google sign-in: the extension hands us the provider
 *  refresh token from the OAuth exchange (already authenticated by the
 *  EasyAccess bearer token), so no second consent step is needed. */
export async function handleCalendarConnectWithRefresh(request: Request, env: CalendarEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (!googleConfigured(env)) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  const user = await requireUser(request, env, fetchImpl);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  let body: { refreshToken?: unknown; accessToken?: unknown };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  if (typeof body.refreshToken !== 'string' || !body.refreshToken || body.refreshToken.length > 2000) {
    return json({ ok: false, error: 'invalid_refresh_token' }, 400);
  }
  const accessToken = typeof body.accessToken === 'string' && body.accessToken.length <= 4000 ? body.accessToken : null;
  try {
    const record = await storeCalendarConnection(env, user.id, body.refreshToken, accessToken, fetchImpl);
    return json({ ok: true, calendarId: record.calendarId });
  } catch (error) {
    const reconnect = error instanceof Error && error.message === 'reconnect_required';
    return json({ ok: false, error: reconnect ? 'reconnect_required' : 'upstream_failed' }, reconnect ? 401 : 502);
  }
}

export async function handleCalendarSync(request: Request, env: CalendarEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (!googleConfigured(env)) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  const user = await requireUser(request, env, fetchImpl);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  const resolved = await resolveRecord(env, user.id);
  if (!resolved) return json({ ok: false, error: 'not_connected' }, 404);

  let body: { items?: unknown };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  if (!validCalendarItems(body.items)) return json({ ok: false, error: 'invalid_items' }, 400);
  const { userId, record } = resolved;

  let accessToken: string;
  let calendarId: string;
  try {
    accessToken = await googleAccessToken(env, userId, record, fetchImpl);
    calendarId = await ensureCalendar(env, userId, record, accessToken, fetchImpl);
  } catch (error) {
    const reconnect = error instanceof Error && error.message === 'reconnect_required';
    return json({ ok: false, error: reconnect ? 'reconnect_required' : 'upstream_failed' }, reconnect ? 401 : 502);
  }

  let created = 0;
  let updated = 0;
  let deleted = 0;
  let skipped = 0;
  const seen = new Set<string>();
  for (const item of body.items) {
    const payload = eventPayload(item);
    if (!payload) { skipped += 1; continue; }
    seen.add(item.id);
    const hash = JSON.stringify(payload);
    const known = record.events[item.id];
    try {
      if (!known) {
        const made = await googleApi(env, accessToken, 'POST', `/calendars/${encodeURIComponent(calendarId)}/events`, payload, fetchImpl);
        const eventId = made.json.id;
        if (made.status >= 200 && made.status < 300 && typeof eventId === 'string') {
          record.events[item.id] = { eventId, hash };
          created += 1;
        } else skipped += 1;
      } else if (known.hash !== hash) {
        const changed = await googleApi(env, accessToken, 'PATCH', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(known.eventId)}`, payload, fetchImpl);
        if (changed.status >= 200 && changed.status < 300) {
          record.events[item.id] = { eventId: known.eventId, hash };
          updated += 1;
        } else skipped += 1;
      }
    } catch { skipped += 1; }
  }
  for (const [assignmentId, known] of Object.entries(record.events)) {
    if (seen.has(assignmentId)) continue;
    try {
      const gone = await googleApi(env, accessToken, 'DELETE', `/calendars/${encodeURIComponent(calendarId)}/events/${encodeURIComponent(known.eventId)}`, undefined, fetchImpl);
      if ((gone.status >= 200 && gone.status < 300) || gone.status === 404) deleted += 1;
    } catch { /* keep the mapping so a later sync retries */ }
    delete record.events[assignmentId];
  }
  record.updatedAt = new Date().toISOString();
  await writeRecord(env, userId, record);
  return json({ ok: true, calendarId, created, updated, deleted, skipped });
}

export async function handleCalendarStatus(request: Request, env: CalendarEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  const user = await requireUser(request, env, fetchImpl);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  const resolved = await resolveRecord(env, user.id);
  return json({ ok: true, connected: Boolean(resolved), calendarId: resolved?.record.calendarId ?? null });
}

export async function handleCalendarDisconnect(request: Request, env: CalendarEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'calendar_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  const user = await requireUser(request, env, fetchImpl);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  const resolved = await resolveRecord(env, user.id);
  if (resolved) {
    accessCache.delete(resolved.userId);
    await env.REMINDERS.delete(calendarKey(resolved.userId));
    const refreshToken = await decryptRefreshToken(env, resolved.record.refreshTokenEnc).catch(() => null);
    if (refreshToken) {
      await fetchImpl(`${GOOGLE_REVOKE_URL}?token=${encodeURIComponent(refreshToken)}`, { method: 'POST', signal: AbortSignal.timeout(10_000) }).catch(() => undefined);
    }
  }
  const alias = await env.REMINDERS.get(aliasKey(user.id));
  if (alias) await env.REMINDERS.delete(aliasKey(user.id));
  return json({ ok: true });
}
