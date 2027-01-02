import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRequest, type TurnstileEnv } from '../worker/index.js';
import type { ReminderKV } from '../worker/reminders.js';

class FakeKV implements ReminderKV {
  store = new Map<string, string>();
  async get(key: string) { return this.store.get(key) ?? null; }
  async put(key: string, value: string) { this.store.set(key, value); }
  async delete(key: string) { this.store.delete(key); }
  async list(options: { prefix: string; cursor?: string }) {
    const keys = [...this.store.keys()].filter(k => k.startsWith(options.prefix)).sort();
    const start = options.cursor ? keys.indexOf(options.cursor) + 1 : 0;
    const page = keys.slice(start, start + 2).map(name => ({ name }));
    return { keys: page, list_complete: start + 2 >= keys.length, cursor: page.at(-1)?.name };
  }
}

function env(kv: FakeKV): TurnstileEnv {
  return {
    ASSETS: { fetch: async () => new Response('site', { headers: { 'content-type': 'text/html' } }) },
    REMINDERS: kv,
    SUPABASE_SECRET_KEY: 'sb_secret_test',
    BREVO_API_KEY: 'brevo-test-key',
    EMAIL_FROM: 'BetterQuest Notifications <betterquest@iexdevs.com>',
  };
}

/** Stand-in for GoTrue on the shared EasyAccess project. */
function fakeGoTrue(calls: { path: string; apikey?: string; body?: Record<string, unknown> }[]) {
  return (async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    calls.push({ path: url.pathname, apikey: headers.apikey, body });
    if (url.origin === 'https://api.brevo.com') {
      calls.push({ path: 'brevo', body: body as Record<string, unknown> });
      return new Response(JSON.stringify({ messageId: 'brevo-1' }), { status: 201, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.endsWith('/auth/v1/admin/generate_link')) {
      assert.equal(headers.apikey, 'sb_secret_test', 'admin mint uses the secret key');
      assert.equal(body?.type, 'magiclink');
      return new Response(JSON.stringify({
        email_otp: '123456',
        action_link: 'https://dwzlgyyblmrqtrfjmfnk.supabase.co/auth/v1/verify?token=abc&type=magiclink&redirect_to=https%3A%2F%2Fbetterquest.iexdevs.com%2F__easyaccess%2Fconfirm',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (url.pathname.endsWith('/auth/v1/otp')) {
      return body?.email === 'sam@example.edu'
        ? new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ error_code: 'otp_send_failed' }), { status: 500 });
    }
    if (url.pathname.endsWith('/auth/v1/token')) {
      return body?.auth_code
        ? new Response(JSON.stringify({ access_token: 'access-token-1', refresh_token: 'refresh-token-1', expires_in: 3600, provider_token: 'provider-access-1', provider_refresh_token: 'provider-refresh-1', user: { id: 'user-1', email: 'sam@example.edu' } }), { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response('{}', { status: 401 });
    }
    if (url.pathname.endsWith('/auth/v1/verify')) {
      return body?.token === '123456'
        ? new Response(JSON.stringify({
            access_token: 'access-token-1', refresh_token: 'refresh-token-1', expires_in: 3600,
            user: { id: 'user-1', email: 'sam@example.edu' },
          }), { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response(JSON.stringify({ error_code: 'otp_expired' }), { status: 401 });
    }
    if (url.pathname.endsWith('/auth/v1/user')) {
      return headers.authorization === 'Bearer access-token-1'
        ? new Response(JSON.stringify({ id: 'user-1', email: 'sam@example.edu' }), { status: 200, headers: { 'content-type': 'application/json' } })
        : new Response('{}', { status: 401 });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
}

async function withGoTrue(run: (calls: { path: string; apikey?: string; body?: Record<string, unknown> }[]) => Promise<void>) {
  const calls: { path: string; apikey?: string; body?: Record<string, unknown> }[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = fakeGoTrue(calls);
  try { await run(calls); } finally { globalThis.fetch = original; }
}

const post = (path: string, body: unknown) => new Request(`https://betterquest.example${path}`, {
  method: 'POST',
  body: JSON.stringify(body),
});

test('email code flow creates the account identity: OTP send then verify returns a session', async () => {
  const kv = new FakeKV();
  await withGoTrue(async calls => {
    const badOtp = await handleRequest(post('/__easyaccess/otp', { email: 'nope' }), env(kv));
    assert.equal(badOtp.status, 400);

    const otp = await handleRequest(post('/__easyaccess/otp', { email: 'sam@example.edu' }), env(kv));
    assert.equal(otp.status, 200);
    assert.deepEqual(await otp.json(), { ok: true });
    const mintCall = calls.find(c => c.path.endsWith('/auth/v1/admin/generate_link'))!;
    assert.equal(mintCall.body?.create_user, undefined);
    const brevoCall = calls.find(c => c.path === 'brevo')!;
    assert.ok(brevoCall, 'the branded OTP email goes out through Brevo');
    const html = String(brevoCall.body?.htmlContent ?? '');
    assert.match(html, /123456/, 'code shown big in its own block');
    assert.match(html, /Sign in with this link instead/);
    assert.match(html, /code%3D123456/, 'magic link carries the code to the confirm page');

    const wrong = await handleRequest(post('/__easyaccess/verify', { email: 'sam@example.edu', code: '000000' }), env(kv));
    assert.equal(wrong.status, 401);
    assert.deepEqual(await wrong.json(), { ok: false, error: 'invalid_code' });

    const verified = await handleRequest(post('/__easyaccess/verify', { email: 'sam@example.edu', code: '123456' }), env(kv));
    assert.equal(verified.status, 200);
    const payload = await verified.json() as { accessToken: string; userId: string; email: string };
    assert.equal(payload.accessToken, 'access-token-1');
    assert.equal(payload.userId, 'user-1');
    assert.equal(payload.email, 'sam@example.edu');
  });
});

test('Google OAuth starts brokered by GoTrue and the callback lands on the confirm page with tokens in the fragment', async () => {
  const kv = new FakeKV();
  await withGoTrue(async () => {
    const start = await handleRequest(post('/__easyaccess/oauth-url', { provider: 'google' }), env(kv));
    assert.equal(start.status, 200);
    const { url } = await start.json() as { url: string };
    const authorize = new URL(url);
    assert.equal(authorize.searchParams.get('provider'), 'google');
    assert.match(authorize.searchParams.get('scopes') ?? '', /auth\/calendar/, 'Google sign-in requests Calendar access so it can auto-connect');
    assert.equal(authorize.searchParams.get('access_type'), 'offline');
    assert.ok(authorize.searchParams.get('code_challenge'));
    const flow = new URL(authorize.searchParams.get('redirect_to')!).searchParams.get('flow')!;
    assert.ok(flow);
    const callback = await handleRequest(new Request(`https://betterquest.example/__easyaccess/callback?flow=${flow}&code=oauth-code`), env(kv));
    assert.equal(callback.status, 302);
    const location = callback.headers.get('location')!;
    assert.match(location, /\/__easyaccess\/confirm#access_token=access-token-1/);
    assert.match(location, /refresh_token=refresh-token-1/);
    assert.match(location, /provider_refresh_token=provider-refresh-1/, 'provider tokens ride the fragment for calendar auto-connect');
    const replay = await handleRequest(new Request(`https://betterquest.example/__easyaccess/callback?flow=${flow}&code=oauth-code`), env(kv));
    assert.match(replay.headers.get('location') ?? '', /error=1/, 'state is single-use');
    const page = await handleRequest(new Request('https://betterquest.example/__easyaccess/confirm?code=123456'), env(kv));
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Signing you in/);
  });
});

test('without the admin secret, OTP falls back to the GoTrue native mailer', async () => {
  const kv = new FakeKV();
  await withGoTrue(async calls => {
    const fallbackEnv = { ...env(kv), SUPABASE_SECRET_KEY: undefined };
    const otp = await handleRequest(post('/__easyaccess/otp', { email: 'sam@example.edu' }), fallbackEnv);
    assert.equal(otp.status, 200);
    const nativeCall = calls.find(c => c.path.endsWith('/auth/v1/otp'))!;
    assert.equal(nativeCall.body?.create_user, true, 'entering an email creates the EasyAccess account');
    assert.ok(nativeCall.apikey, 'the public publishable key identifies the project');
    assert.equal(calls.some(c => c.path === 'brevo'), false, 'no branded send without the admin key');
  });
});

test('synced preferences round-trip for the signed-in account and reject strangers', async () => {
  const kv = new FakeKV();
  await withGoTrue(async () => {
    const noAuth = await handleRequest(new Request('https://betterquest.example/__easyaccess/preferences'), env(kv));
    assert.equal(noAuth.status, 401);

    const prefs = {
      theme: 'dark',
      features: { animations: false },
      emailReminders: { email: 'sam@example.edu', mode: 'daily', token: 'token-value-123456' },
    };
    const put = await handleRequest(new Request('https://betterquest.example/__easyaccess/preferences', {
      method: 'PUT',
      headers: { authorization: 'Bearer access-token-1' },
      body: JSON.stringify({ prefs }),
    }), env(kv));
    assert.equal(put.status, 200);

    const got = await handleRequest(new Request('https://betterquest.example/__easyaccess/preferences', {
      headers: { authorization: 'Bearer access-token-1' },
    }), env(kv));
    assert.equal(got.status, 200);
    const payload = await got.json() as { prefs: typeof prefs };
    assert.deepEqual(payload.prefs, prefs);
    assert.ok(await kv.get('eaprefs:user-1'), 'preferences are stored under the account id');

    const invalid = await handleRequest(new Request('https://betterquest.example/__easyaccess/preferences', {
      method: 'PUT',
      headers: { authorization: 'Bearer access-token-1' },
      body: JSON.stringify({ prefs: { theme: 'neon', accessToken: 'nope' } }),
    }), env(kv));
    assert.equal(invalid.status, 400, 'unknown fields and bad values never reach storage');
  });
});

test('preferences endpoint degrades to 503 without the KV binding', async () => {
  const response = await handleRequest(new Request('https://betterquest.example/__easyaccess/preferences'), {
    ASSETS: { fetch: async () => new Response('site', { headers: { 'content-type': 'text/html' } }) },
  });
  assert.equal(response.status, 503);
});
