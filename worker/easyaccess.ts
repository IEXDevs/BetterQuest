import { emailAddress, emailReminderMode, isEmailReminderPreferences, object, themePreference } from '../src/shared/validation';
import type { ReminderKV } from './reminders';

/**
 * EasyAccess broker for BetterQuest.
 *
 * Identity comes from the shared IEXDevs Supabase project (the same GoTrue
 * project UTMAX and bIDA sign in with): entering an email sends a one-time
 * code, and verifying it signs the user in or creates their EasyAccess
 * account. The extension keeps the GoTrue session tokens on the device; this
 * Worker validates them (/auth/v1/user) before reading or writing the user's
 * synced BetterQuest preferences. No Supabase secret key is needed or used —
 * only the public publishable key, the same one the sibling apps ship.
 */
export interface EasyAccessEnv {
  REMINDERS?: ReminderKV;
  SUPABASE_URL?: string;
  NEXT_PUBLIC_SUPABASE_URL?: string;
  SUPABASE_PUBLISHABLE_KEY?: string;
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
}

const DEFAULT_SUPABASE_URL = 'https://dwzlgyyblmrqtrfjmfnk.supabase.co';
const DEFAULT_PUBLISHABLE_KEY = 'sb_publishable_7e26qV7LweEXblxl3Arekw_GUTnA6iR';

const preferencesKey = (userId: string) => `eaprefs:${userId}`;

const attempts = new Map<string, { count: number; resetAt: number }>();
function rateLimited(request: Request): boolean {
  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || current.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + 60_000 });
    return false;
  }
  if (current.count >= 10) return true;
  current.count += 1;
  return false;
}

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function easyAccessConfig(env: EasyAccessEnv): { url: string; publishableKey: string } {
  return {
    url: (env.SUPABASE_URL?.trim() || env.NEXT_PUBLIC_SUPABASE_URL?.trim() || DEFAULT_SUPABASE_URL).replace(/\/+$/, ''),
    publishableKey: env.SUPABASE_PUBLISHABLE_KEY?.trim() || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim() || DEFAULT_PUBLISHABLE_KEY,
  };
}

async function goTrueFetch(env: EasyAccessEnv, path: string, init: RequestInit, fetchImpl: typeof fetch): Promise<Response> {
  const { url, publishableKey } = easyAccessConfig(env);
  return fetchImpl(`${url}${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', apikey: publishableKey, ...(init.headers ?? {}) },
    signal: AbortSignal.timeout(10_000),
  });
}

export async function handleEasyAccessOtp(request: Request, env: EasyAccessEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  let body: { email?: unknown };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  if (!emailAddress(body.email)) return json({ ok: false, error: 'invalid_email' }, 400);
  try {
    const origin = new URL(request.url).origin;
    const response = await goTrueFetch(env, `/auth/v1/otp?redirect_to=${encodeURIComponent(`${origin}/__easyaccess/confirm`)}`, {
      method: 'POST',
      body: JSON.stringify({ email: body.email, create_user: true, redirect_to: `${origin}/__easyaccess/confirm` }),
    }, fetchImpl);
    if (!response.ok) {
      const payload = await response.json().catch(() => ({})) as { error_code?: unknown };
      if (response.status === 429 || payload.error_code === 'over_email_send_rate_limit') {
        return json({ ok: false, error: 'rate_limited' }, 429);
      }
      console.warn('EasyAccess OTP send failed', response.status, payload.error_code ?? '');
      return json({ ok: false, error: 'code_send_failed' }, 502);
    }
  } catch (error) {
    console.warn('EasyAccess OTP request failed', error);
    return json({ ok: false, error: 'code_send_failed' }, 502);
  }
  return json({ ok: true });
}

export async function handleEasyAccessVerify(request: Request, env: EasyAccessEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  let body: { email?: unknown; code?: unknown };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  if (!emailAddress(body.email) || typeof body.code !== 'string' || !/^\d{4,10}$/.test(body.code)) {
    return json({ ok: false, error: 'invalid_code' }, 400);
  }
  try {
    const response = await goTrueFetch(env, '/auth/v1/verify', {
      method: 'POST',
      body: JSON.stringify({ type: 'email', email: body.email, token: body.code }),
    }, fetchImpl);
    const payload = await response.json().catch(() => ({})) as {
      access_token?: unknown; refresh_token?: unknown; expires_in?: unknown;
      user?: { id?: unknown; email?: unknown };
    };
    if (!response.ok || typeof payload.access_token !== 'string' || !payload.user?.id) {
      return json({ ok: false, error: 'invalid_code' }, 401);
    }
    const expiresIn = typeof payload.expires_in === 'number' && payload.expires_in > 0 ? payload.expires_in : 3600;
    return json({
      ok: true,
      accessToken: payload.access_token,
      refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : null,
      expiresAt: new Date(Date.now() + expiresIn * 1000).toISOString(),
      userId: payload.user.id,
      email: typeof payload.user.email === 'string' ? payload.user.email : body.email,
    });
  } catch (error) {
    console.warn('EasyAccess verify request failed', error);
    return json({ ok: false, error: 'verify_failed' }, 502);
  }
}

interface AuthenticatedUser { id: string; email: string }

async function requireUser(request: Request, env: EasyAccessEnv, fetchImpl: typeof fetch): Promise<AuthenticatedUser | null> {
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

export interface SyncedPreferencesBody {
  theme?: 'light' | 'dark' | 'system';
  features?: { assignments?: boolean; bookmarks?: boolean; animations?: boolean; celebrations?: boolean; whimsy?: boolean };
  emailReminders?: { email: string; mode: 'due-soon' | 'daily'; token: string } | null;
  emailRemindersSkipped?: boolean;
}

export function validSyncedPreferences(value: unknown): value is SyncedPreferencesBody {
  if (!object(value)) return false;
  const allowed = ['theme', 'features', 'emailReminders', 'emailRemindersSkipped'];
  if (!Object.keys(value).every(key => allowed.includes(key))) return false;
  if (value.theme !== undefined && !themePreference(value.theme)) return false;
  if (value.features !== undefined) {
    if (!object(value.features)) return false;
    const features = value.features;
    const featureKeys = ['assignments', 'bookmarks', 'animations', 'celebrations', 'whimsy'];
    if (!Object.keys(features).every(key => featureKeys.includes(key) && typeof features[key] === 'boolean')) return false;
  }
  if (value.emailReminders !== undefined && value.emailReminders !== null) {
    if (!isEmailReminderPreferences(value.emailReminders)) return false;
    if (!emailReminderMode(value.emailReminders.mode)) return false;
  }
  if (value.emailRemindersSkipped !== undefined && typeof value.emailRemindersSkipped !== 'boolean') return false;
  return true;
}

export async function handleEasyAccessPreferences(request: Request, env: EasyAccessEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'sync_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  const user = await requireUser(request, env, fetchImpl);
  if (!user) return json({ ok: false, error: 'unauthorized' }, 401);
  if (request.method === 'GET') {
    const raw = await env.REMINDERS.get(preferencesKey(user.id));
    if (!raw) return json({ ok: true, prefs: null });
    try {
      const parsed = JSON.parse(raw) as { prefs?: unknown; updatedAt?: unknown };
      return json({ ok: true, prefs: parsed.prefs ?? null, updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : null });
    } catch { return json({ ok: true, prefs: null }); }
  }
  if (request.method === 'PUT') {
    let body: { prefs?: unknown };
    try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
    if (!validSyncedPreferences(body.prefs)) return json({ ok: false, error: 'invalid_preferences' }, 400);
    const updatedAt = new Date().toISOString();
    await env.REMINDERS.put(preferencesKey(user.id), JSON.stringify({ prefs: body.prefs, updatedAt }));
    return json({ ok: true, updatedAt });
  }
  return json({ ok: false, error: 'method_not_allowed' }, 405);
}
