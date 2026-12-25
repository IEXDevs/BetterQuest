import assert from 'node:assert/strict';
import test from 'node:test';

import { cspWithTurnstile, handleRequest, isLifecyclePagePath, type TurnstileEnv } from '../worker/index.js';

const baseCsp = "default-src 'self'; base-uri 'self'; connect-src 'none'; font-src 'self'; form-action 'none'; frame-ancestors 'none'; img-src 'self' data:; object-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'";

function htmlAsset(): Response {
  return new Response('<!doctype html><html><head><title>BetterQuest</title></head><body><main>Product content</main></body></html>', {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'content-security-policy': baseCsp,
    },
  });
}

function configuredEnv(asset: () => Response = htmlAsset): TurnstileEnv {
  return {
    ASSETS: { fetch: async () => asset() },
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: 'test-site-key',
    TURNSTILE_SECRET_KEY: 'test-secret-key',
  };
}

async function withMockedSiteverify(success: boolean, run: () => Promise<void>): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(JSON.stringify({ success, 'error-codes': [] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  })) as typeof fetch;

  try {
    await run();
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('Turnstile worker passes assets through unchanged when keys are absent', async () => {
  const response = await handleRequest(new Request('https://betterquest.example/'), {
    ASSETS: { fetch: async () => htmlAsset() },
  });

  const html = await response.text();
  assert.equal(html.includes('Product content'), true);
  assert.equal(html.includes('bq-human-check'), false);
});

test('Turnstile verification endpoint degrades instead of blocking when keys are absent', async () => {
  const response = await handleRequest(new Request('https://betterquest.example/__turnstile/verify', {
    method: 'POST',
    body: JSON.stringify({ token: 'token' }),
  }), {
    ASSETS: { fetch: async () => htmlAsset() },
  });

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: 'turnstile_not_configured' });
});

test('unverified HTML visitors receive the lightweight check while page content remains in the HTML', async () => {
  const response = await handleRequest(new Request('https://betterquest.example/'), configuredEnv());
  const html = await response.text();

  assert.equal(response.status, 200);
  assert.equal(html.includes('Product content'), true);
  assert.equal(html.includes('data-bq-turnstile-gate'), true);
  assert.equal(html.includes('/turnstile-gate.js'), true);
  assert.equal(html.includes('Quick human check'), true);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(response.headers.get('vary') ?? '', /Cookie/);

  const csp = response.headers.get('content-security-policy') ?? '';
  assert.match(csp, /script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /connect-src[^;]*'self'/);
  assert.doesNotMatch(csp, /connect-src\s+'none'/);
});

test('non-HTML assets are not rewritten', async () => {
  const response = await handleRequest(new Request('https://betterquest.example/logo.png'), configuredEnv(() => new Response('image', {
    headers: { 'content-type': 'image/png' },
  })));

  assert.equal(await response.text(), 'image');
});

test('successful verification sets a signed cookie that passes subsequent HTML requests', async () => {
  await withMockedSiteverify(true, async () => {
    const verifyResponse = await handleRequest(new Request('https://betterquest.example/__turnstile/verify', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '198.51.100.10' },
      body: JSON.stringify({ token: 'valid-token' }),
    }), configuredEnv());

    assert.equal(verifyResponse.status, 200);
    const cookie = verifyResponse.headers.get('set-cookie')?.split(';')[0];
    assert.match(cookie ?? '', /^bq_human=v1\.\d+\.[a-f0-9]{64}$/);
    assert.match(verifyResponse.headers.get('set-cookie') ?? '', /HttpOnly/);
    assert.match(verifyResponse.headers.get('set-cookie') ?? '', /SameSite=Lax/);

    const pageResponse = await handleRequest(new Request('https://betterquest.example/', {
      headers: { cookie: cookie ?? '' },
    }), configuredEnv());
    const html = await pageResponse.text();
    assert.equal(html.includes('Product content'), true);
    assert.equal(html.includes('bq-human-check'), false);
    assert.equal(pageResponse.headers.get('cache-control'), 'no-store');
    assert.match(pageResponse.headers.get('vary') ?? '', /Cookie/);
  });
});

test('failed verification rejects the token without setting a cookie', async () => {
  await withMockedSiteverify(false, async () => {
    const response = await handleRequest(new Request('https://betterquest.example/__turnstile/verify', {
      method: 'POST',
      headers: { 'cf-connecting-ip': '198.51.100.11' },
      body: JSON.stringify({ token: 'bad-token' }),
    }), configuredEnv());

    assert.equal(response.status, 403);
    assert.equal(response.headers.get('set-cookie'), null);
  });
});

test('install and uninstall lifecycle pages bypass the human check', async () => {
  assert.equal(isLifecyclePagePath('/thank-you'), true);
  assert.equal(isLifecyclePagePath('/thank-you/'), true);
  assert.equal(isLifecyclePagePath('/uninstall'), true);
  assert.equal(isLifecyclePagePath('/uninstall/'), true);
  assert.equal(isLifecyclePagePath('/privacy'), false);

  for (const path of ['/thank-you', '/uninstall/']) {
    const response = await handleRequest(new Request(`https://betterquest.example${path}`), configuredEnv());
    const html = await response.text();
    assert.equal(html.includes('Product content'), true);
    assert.equal(html.includes('bq-human-check'), false);
  }
});

test('verification endpoint honors the configured per-IP rate limiter', async () => {
  let limitedKey = '';
  const env: TurnstileEnv = {
    ...configuredEnv(),
    TURNSTILE_VERIFY_RATE_LIMITER: {
      limit: async ({ key }) => {
        limitedKey = key;
        return { success: false };
      },
    },
  };

  const response = await handleRequest(new Request('https://betterquest.example/__turnstile/verify', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '198.51.100.12' },
    body: JSON.stringify({ token: 'token' }),
  }), env);

  assert.equal(response.status, 429);
  assert.equal(limitedKey, 'turnstile-verify:198.51.100.12');
  assert.equal(response.headers.get('retry-after'), '60');
});

test('CSP merge adds Turnstile without weakening unrelated directives', () => {
  const csp = cspWithTurnstile(baseCsp);

  assert.match(csp, /default-src 'self'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /script-src 'self' 'wasm-unsafe-eval' https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /connect-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.match(csp, /frame-src https:\/\/challenges\.cloudflare\.com/);
});
