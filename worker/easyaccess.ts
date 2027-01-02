import { emailAddress, emailReminderMode, isEmailReminderPreferences, object, themePreference } from '../src/shared/validation';
import { DEFAULT_REPLY_TO, escapeHtml as escapeEmailHtml, legalFooterHtml, legalFooterText, sendViaBrevo, toolsFooterHtml, toolsFooterText } from './reminders';
import { storeCalendarConnection } from './calendar';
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
  /** Admin key for minting OTP codes so Brevo can deliver the branded email. */
  SUPABASE_SECRET_KEY?: string;
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
  EMAIL_REPLY_TO?: string;
  SITE_ORIGIN?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

const escapeHtml = escapeEmailHtml;

export function buildOtpEmail(code: string, magicLink: string): { subject: string; text: string; html: string } {
  const subject = 'Your BetterQuest sign-in code';
  const text = `BetterQuest Notifications\n\nYour sign-in code\n\nEnter this code in BetterQuest to sign in${''}:\n\n${code}\n\nOr sign in with this link instead:\n${magicLink}\n\nThe code expires in about an hour. If you didn’t ask for this, ignore this email — no one can sign in without the code.\n\nQuestions? Reply to this email — it goes to ${DEFAULT_REPLY_TO}.\n\n${toolsFooterText()}\n\n${legalFooterText()}`;
  const html = `<div style="background:#f4f4f5;padding:28px 12px;font-family:system-ui,-apple-system,sans-serif">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;padding:28px 26px;color:#09090b">
      <img src="https://betterquest.iexdevs.com/email/iex-banner.gif" alt="IEXDevs" width="504" style="display:block;width:100%;height:auto;border-radius:12px;margin:0 0 20px">
      <div style="text-align:center">
        <div style="font-size:13px;font-weight:700;letter-spacing:.02em;color:#71717a">BetterQuest Notifications</div>
        <h1 style="font-size:20px;line-height:1.3;margin:10px 0 6px">Your sign-in code</h1>
        <p style="margin:0;color:#52525b;font-size:14px;line-height:1.55">Enter this code in BetterQuest to sign in. It expires in about an hour.</p>
        <div style="background:#f4f4f5;border:1px solid #e4e4e7;border-radius:14px;padding:20px 16px;margin:22px 0">
          <div style="font-size:34px;font-weight:750;letter-spacing:.3em;text-indent:.3em;color:#09090b;font-variant-numeric:tabular-nums slashed-zero">${escapeHtml(code)}</div>
          <div style="font-size:12px;color:#71717a;margin-top:8px">Select the code to copy it</div>
        </div>
        <p style="margin:0"><a href="${escapeHtml(magicLink)}" style="display:inline-block;background:#09090b;color:#ffffff;text-decoration:none;font-weight:650;font-size:15px;padding:12px 24px;border-radius:999px">Sign in with this link instead</a></p>
        <p style="margin:18px 0 0;color:#52525b;font-size:13px;line-height:1.55">If you didn’t ask for this, ignore this email — no one can sign in without the code.</p>
        <p style="margin:10px 0 0;color:#52525b;font-size:13px;line-height:1.55">Questions? Reply to this email — it goes to <a href="mailto:${DEFAULT_REPLY_TO}" style="color:#09090b;text-decoration:underline;text-underline-offset:2px">${DEFAULT_REPLY_TO}</a>.</p>
      </div>
      ${toolsFooterHtml()}
      ${legalFooterHtml()}
    </div>
  </div>`;
  return { subject, text, html };
}

export function handleEasyAccessConfirmPage(request: Request): Response {
  const params = new URL(request.url).searchParams;
  const code = params.get('code') ?? '';
  const safeCode = /^[0-9a-zA-Z-]{4,32}$/.test(code) ? code : '';
  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Signing you in | BetterQuest</title>
<style>body{margin:0;background:#f4f4f5;font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100dvh;padding:20px}main{background:#fff;border:1px solid #e4e4e7;border-radius:16px;padding:28px 26px;max-width:440px;width:100%;text-align:center;color:#09090b}h1{font-size:20px;margin:12px 0 6px}p{color:#52525b;font-size:14px;line-height:1.55;margin:0}.code{font-size:30px;font-weight:750;letter-spacing:.3em;text-indent:.3em;background:#f4f4f5;border:1px solid #e4e4e7;border-radius:14px;padding:18px;margin:18px 0;font-variant-numeric:tabular-nums}</style></head>
<body><main>
<img src="https://betterquest.iexdevs.com/email/iex-banner.gif" alt="IEXDevs" style="width:100%;height:auto;border-radius:12px;display:block">
<h1 id="title">Signing you in…</h1>
<p id="message">Handing your sign-in back to BetterQuest.</p>
${safeCode ? `<div class="code" id="code">${safeCode}</div><p id="fallback">If BetterQuest does not finish signing in, enter this code there manually.</p>` : ''}
</main>
<script>
(function () {
  var hash = new URLSearchParams(location.hash.slice(1));
  var accessToken = hash.get('access_token');
  var title = document.getElementById('title');
  var message = document.getElementById('message');
  function fail() {
    title.textContent = 'One more step';
    message.textContent = 'Enter the code above in BetterQuest to finish signing in.';
  }
  if (!accessToken || !window.chrome || !chrome.runtime || !chrome.runtime.sendMessage) { fail(); return; }
  try {
    chrome.runtime.sendMessage(
      'haifocmambbdnmklhpjaclhehcmfhpoj',
      { type: 'betterquest:easyaccess:session', accessToken: accessToken, refreshToken: hash.get('refresh_token'), expiresIn: Number(hash.get('expires_in') || 3600), providerRefreshToken: hash.get('provider_refresh_token'), providerAccessToken: hash.get('provider_token') },
      function (response) {
        if (response && response.ok) {
          title.textContent = 'You’re signed in';
          message.textContent = 'Return to your Quest tab — BetterQuest is ready. You can close this page.';
          var c = document.getElementById('code'); if (c) c.remove();
          var f = document.getElementById('fallback'); if (f) f.remove();
        } else { fail(); }
      }
    );
  } catch (e) { fail(); }
})();
</script></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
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
  const origin = new URL(request.url).origin;
  // Branded path: mint the code via GoTrue admin, deliver it ourselves via
  // Brevo (code block + magic-link button). Falls back to GoTrue's native
  // mailer when the admin key or Brevo is not configured.
  const secretKey = env.SUPABASE_SECRET_KEY?.trim();
  if (secretKey && env.BREVO_API_KEY?.trim() && env.EMAIL_FROM?.trim()) {
    try {
      const { url } = easyAccessConfig(env);
      const confirmUrl = `${origin}/__easyaccess/confirm`;
      const minted = await fetchImpl(`${url}/auth/v1/admin/generate_link`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', apikey: secretKey, authorization: `Bearer ${secretKey}` },
        body: JSON.stringify({ type: 'magiclink', email: body.email, options: { redirect_to: confirmUrl } }),
        signal: AbortSignal.timeout(10_000),
      });
      const mintedPayload = await minted.json().catch(() => ({})) as { email_otp?: unknown; action_link?: unknown; error_code?: unknown };
      if (minted.ok && typeof mintedPayload.email_otp === 'string' && typeof mintedPayload.action_link === 'string') {
        // Carry the code on the post-verify landing page as a fallback.
        let magicLink = mintedPayload.action_link;
        try {
          const parsed = new URL(magicLink);
          const redirectTo = parsed.searchParams.get('redirect_to');
          if (redirectTo) {
            const landing = new URL(redirectTo);
            landing.searchParams.set('code', mintedPayload.email_otp);
            landing.searchParams.set('email', body.email);
            parsed.searchParams.set('redirect_to', landing.href);
            magicLink = parsed.href;
          }
        } catch { /* keep the original action link */ }
        const built = buildOtpEmail(mintedPayload.email_otp, magicLink);
        if (await sendViaBrevo(env, { to: body.email, replyTo: DEFAULT_REPLY_TO, ...built })) {
          return json({ ok: true });
        }
        console.warn('Branded OTP email send failed; falling back to GoTrue mailer');
      } else if (minted.status === 429 || mintedPayload.error_code === 'over_email_send_rate_limit') {
        return json({ ok: false, error: 'rate_limited' }, 429);
      } else {
        console.warn('OTP mint failed; falling back to GoTrue mailer', minted.status, mintedPayload.error_code ?? '');
      }
    } catch (error) {
      console.warn('Branded OTP path failed; falling back to GoTrue mailer', error);
    }
  }
  try {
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

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Starts a provider OAuth flow brokered by GoTrue (PKCE). The verifier is
 *  kept server-side in KV; the browser only ever carries the code. */
export async function handleEasyAccessOAuthUrl(request: Request, env: EasyAccessEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  void fetchImpl;
  if (!env.REMINDERS) return json({ ok: false, error: 'oauth_not_configured' }, 503);
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  let body: { provider?: unknown; deviceCode?: unknown };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  if (body.provider !== 'google') return json({ ok: false, error: 'unsupported_provider' }, 400);
  const deviceCode = typeof body.deviceCode === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(body.deviceCode) ? body.deviceCode : null;
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64url(new Uint8Array(digest));
  const state = crypto.randomUUID();
  await env.REMINDERS.put(`oauthstate:${state}`, JSON.stringify({ verifier, deviceCode }), { expirationTtl: 600 });
  const { url, publishableKey } = easyAccessConfig(env);
  const origin = new URL(request.url).origin;
  const authorize = new URL(`${url}/auth/v1/authorize`);
  authorize.searchParams.set('provider', 'google');
  authorize.searchParams.set('redirect_to', `${origin}/__easyaccess/callback?flow=${state}`);
  authorize.searchParams.set('code_challenge', challenge);
  authorize.searchParams.set('code_challenge_method', 's256');
  authorize.searchParams.set('apikey', publishableKey);
  // Google sign-in also requests Calendar access so the BetterQuest calendar
  // can auto-connect (see /__calendar/connect-with-refresh) without a
  // second consent step. Declining it just leaves calendar unconnected.
  authorize.searchParams.set('scopes', 'https://www.googleapis.com/auth/calendar');
  authorize.searchParams.set('access_type', 'offline');
  authorize.searchParams.set('prompt', 'consent');
  return json({ ok: true, url: authorize.href });
}

/** Exchanges the provider code server-side, then lands on the confirm page
 *  with the session in the URL fragment (never sent to the server). */
export async function handleEasyAccessOAuthCallback(request: Request, env: EasyAccessEnv, fetchImpl: typeof fetch = fetch): Promise<Response> {
  const origin = new URL(request.url).origin;
  const fail = () => new Response(null, {
    status: 302,
    headers: { location: `${origin}/__easyaccess/confirm?error=1`, 'cache-control': 'no-store' },
  });
  if (!env.REMINDERS) return fail();
  const params = new URL(request.url).searchParams;
  const code = params.get('code');
  const flow = params.get('flow');
  if (!code || !flow) return fail();
  const rawState = await env.REMINDERS.get(`oauthstate:${flow}`);
  if (!rawState) return fail();
  await env.REMINDERS.delete(`oauthstate:${flow}`);
  let verifier: unknown;
  let deviceCode: unknown;
  try {
    const parsedState = JSON.parse(rawState) as { verifier?: unknown; deviceCode?: unknown };
    verifier = parsedState.verifier;
    deviceCode = parsedState.deviceCode;
  } catch { return fail(); }
  if (typeof verifier !== 'string' || !verifier) return fail();
  try {
    const response = await goTrueFetch(env, '/auth/v1/token?grant_type=pkce', {
      method: 'POST',
      body: JSON.stringify({ auth_code: code, code_verifier: verifier }),
    }, fetchImpl);
    const payload = await response.json().catch(() => ({})) as { access_token?: unknown; refresh_token?: unknown; expires_in?: unknown; provider_token?: unknown; provider_refresh_token?: unknown; user?: { id?: unknown } };
    if (!response.ok || typeof payload.access_token !== 'string') return fail();
    const fragment = new URLSearchParams({
      access_token: payload.access_token,
      refresh_token: typeof payload.refresh_token === 'string' ? payload.refresh_token : '',
      expires_in: String(typeof payload.expires_in === 'number' ? payload.expires_in : 3600),
      token_type: 'bearer',
    });
    if (typeof payload.provider_refresh_token === 'string' && payload.provider_refresh_token) {
      fragment.set('provider_refresh_token', payload.provider_refresh_token);
    }
    if (typeof payload.provider_token === 'string' && payload.provider_token) {
      fragment.set('provider_token', payload.provider_token);
    }
    // Device hand-off: park the session for the requesting install to poll
    // (works for any extension ID, unlike the confirm page's direct message).
    if (typeof deviceCode === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(deviceCode)) {
      await env.REMINDERS.put(`device:${deviceCode}`, JSON.stringify({
        accessToken: payload.access_token,
        refreshToken: typeof payload.refresh_token === 'string' ? payload.refresh_token : null,
        expiresIn: typeof payload.expires_in === 'number' ? payload.expires_in : 3600,
        providerRefreshToken: typeof payload.provider_refresh_token === 'string' ? payload.provider_refresh_token : null,
        providerAccessToken: typeof payload.provider_token === 'string' ? payload.provider_token : null,
      }), { expirationTtl: 300 });
    }
    // Auto-connect the BetterQuest calendar server-side from the provider
    // refresh token, so it links even if the extension hand-off misses.
    if (typeof payload.provider_refresh_token === 'string' && payload.provider_refresh_token && env.GOOGLE_CLIENT_ID?.trim() && env.GOOGLE_CLIENT_SECRET?.trim()) {
      try {
        const userId = payload.user?.id;
        if (typeof userId === 'string' && userId) {
          await storeCalendarConnection(
            env,
            userId,
            payload.provider_refresh_token,
            typeof payload.provider_token === 'string' ? payload.provider_token : null,
            fetchImpl,
          );
        }
      } catch { /* sign-in still succeeds; connect button remains available */ }
    }
    return new Response(null, {
      status: 302,
      headers: { location: `${origin}/__easyaccess/confirm#${fragment.toString()}`, 'cache-control': 'no-store' },
    });
  } catch { return fail(); }
}

/** One-time pickup of the session parked by the OAuth callback for the
 *  install that started the flow (matched by its random device code). */
export async function handleEasyAccessSessionPoll(request: Request, env: EasyAccessEnv): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'oauth_not_configured' }, 503);
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  let body: { deviceCode?: unknown };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  if (typeof body.deviceCode !== 'string' || !/^[A-Za-z0-9_-]{16,64}$/.test(body.deviceCode)) {
    return json({ ok: false, error: 'invalid_device_code' }, 400);
  }
  const raw = await env.REMINDERS.get(`device:${body.deviceCode}`);
  if (!raw) return json({ ok: true, pending: true });
  await env.REMINDERS.delete(`device:${body.deviceCode}`);
  try {
    const session = JSON.parse(raw) as Record<string, unknown>;
    return json({ ok: true, pending: false, ...session });
  } catch { return json({ ok: true, pending: true }); }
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
