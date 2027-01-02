import assert from 'node:assert/strict';
import test from 'node:test';
import { handleRequest, type TurnstileEnv } from '../worker/index.js';
import type { ReminderKV } from '../worker/reminders.js';
import { calendarItemsFromState } from '../src/features/google-calendar/sync';
import { emptyState } from '../src/shared/models';
import { assignment, course } from './fixtures/models';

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
    GOOGLE_CLIENT_ID: 'google-client-id',
    GOOGLE_CLIENT_SECRET: 'google-client-secret',
    TURNSTILE_SECRET_KEY: 'test-encryption-secret',
  };
}

interface GoogleCall { method: string; path: string; body?: Record<string, unknown> }

function fakeGoogle(calls: GoogleCall[]) {
  let eventSeq = 0;
  return (async (input: unknown, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const bodyText = init?.body ? String(init.body) : '';
    const json = (status: number, payload: unknown) => new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } });

    if (url.pathname.endsWith('/auth/v1/user')) {
      return headers.authorization === 'Bearer good-token'
        ? json(200, { id: 'user-1', email: 'sam@example.edu' })
        : json(401, {});
    }
    if (url.pathname.endsWith('/auth/v1/token')) {
      const body = JSON.parse(bodyText) as Record<string, unknown>;
      return body.auth_code === 'google-code'
        ? json(200, { user: { id: 'user-1', email: 'sam@example.edu' }, provider_refresh_token: 'refresh-1' })
        : json(401, {});
    }
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/token') {
      const params = new URLSearchParams(bodyText);
      assert.equal(params.get('client_id'), 'google-client-id');
      return params.get('refresh_token') === 'refresh-1'
        ? json(200, { access_token: 'google-access', expires_in: 3600 })
        : json(400, { error: 'invalid_grant' });
    }
    if (url.origin === 'https://oauth2.googleapis.com' && url.pathname === '/revoke') {
      calls.push({ method, path: url.pathname });
      return json(200, {});
    }
    if (url.origin === 'https://www.googleapis.com') {
      calls.push({ method, path: decodeURIComponent(url.pathname), body: bodyText ? JSON.parse(bodyText) as Record<string, unknown> : undefined });
      if (url.pathname.endsWith('/calendars/')) return json(201, { id: 'cal-1' });
      if (method === 'POST') { eventSeq += 1; return json(201, { id: `evt-${eventSeq}` }); }
      if (method === 'PATCH') return json(200, { id: 'patched' });
      if (method === 'DELETE') return new Response(null, { status: 204 });
    }
    return json(404, {});
  }) as typeof fetch;
}

async function withGoogle(run: (calls: GoogleCall[]) => Promise<void>) {
  const calls: GoogleCall[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = fakeGoogle(calls);
  try { await run(calls); } finally { globalThis.fetch = original; }
}

const authed = (path: string, init: RequestInit = {}) => new Request(`https://betterquest.example${path}`, {
  ...init,
  headers: { authorization: 'Bearer good-token', ...(init.headers ?? {}) },
});

const item = (id: string, deadlineIso: string | null, completed = false) => ({
  id, title: `HW ${id}`, courseTitle: 'M 408D', deadlineIso, timeZone: 'America/Chicago', completed,
  url: `https://quest.cns.utexas.edu/student/instances/route?instance=${id}`,
});

async function connect(kv: FakeKV) {
  const authorize = await handleRequest(authed('/__calendar/authorize-url', { method: 'POST', body: '{}' }), env(kv));
  assert.equal(authorize.status, 200);
  const { url } = await authorize.json() as { url: string };
  const parsed = new URL(url);
  assert.equal(parsed.searchParams.get('provider'), 'google');
  assert.match(parsed.searchParams.get('scopes') ?? '', /auth\/calendar/);
  const redirectTo = new URL(parsed.searchParams.get('redirect_to')!);
  const flow = redirectTo.searchParams.get('flow')!;
  assert.ok(flow);
  const callback = await handleRequest(new Request(`https://betterquest.example/__calendar/callback?flow=${flow}&code=google-code`), env(kv));
  assert.equal(callback.status, 200);
  assert.match(await callback.text(), /connected/i);
}

test('authorize requires sign-in, callback creates the BetterQuest calendar, status reflects it', async () => {
  const kv = new FakeKV();
  await withGoogle(async calls => {
    const anon = await handleRequest(new Request('https://betterquest.example/__calendar/authorize-url', { method: 'POST', body: '{}' }), env(kv));
    assert.equal(anon.status, 401);

    const before = await handleRequest(authed('/__calendar/status'), env(kv));
    assert.deepEqual((await before.json() as { connected: boolean }).connected, false);

    await connect(kv);
    const calendarCreate = calls.find(c => c.path.endsWith('/calendars/'));
    assert.equal(calendarCreate?.body?.summary, 'BetterQuest');
    const stored = await kv.get('gcal:user-1');
    assert.ok(stored && !stored.includes('refresh-1'), 'refresh token is encrypted at rest');
    assert.match(stored!, /cal-1/);

    const after = await handleRequest(authed('/__calendar/status'), env(kv));
    const payload = await after.json() as { connected: boolean; calendarId: string };
    assert.equal(payload.connected, true);
    assert.equal(payload.calendarId, 'cal-1');
  });
});

test('sync creates events once, updates on change, deletes removed, completed marked', async () => {
  const kv = new FakeKV();
  await withGoogle(async calls => {
    await connect(kv);
    calls.length = 0;
    const sync = (items: unknown) => handleRequest(authed('/__calendar/sync', { method: 'POST', body: JSON.stringify({ items }) }), env(kv));

    const first = await sync([item('a1', '2026-10-09T05:00:00.000Z'), item('a2', '2026-10-10T05:00:00.000Z', true), item('a3', null)]);
    const firstPayload = await first.json() as { created: number; skipped: number };
    assert.equal(firstPayload.created, 2);
    assert.equal(firstPayload.skipped, 1, 'no-deadline homework cannot be placed');
    const creates = calls.filter(c => c.method === 'POST' && c.path.includes('/events'));
    assert.equal(creates.length, 2);
    assert.equal(creates[0].body?.summary, 'HW a1');
    assert.equal(creates[1].body?.summary, '✓ HW a2');
    assert.equal((creates[0].body?.start as { dateTime: string }).dateTime, '2026-10-09T05:00:00.000Z');

    const again = await sync([item('a1', '2026-10-09T05:00:00.000Z'), item('a2', '2026-10-10T05:00:00.000Z', true), item('a3', null)]);
    const againPayload = await again.json() as { created: number; updated: number; deleted: number };
    assert.deepEqual([againPayload.created, againPayload.updated, againPayload.deleted], [0, 0, 0], 'unchanged sync is a no-op');

    const changed = item('a1', '2026-10-09T05:00:00.000Z');
    changed.title = 'HW a1 renamed';
    const third = await sync([changed, item('a3', null)]);
    const thirdPayload = await third.json() as { updated: number; deleted: number };
    assert.equal(thirdPayload.updated, 1);
    assert.equal(thirdPayload.deleted, 1, 'a2 disappeared from the desired set and was deleted');
  });
});

test('sync without connecting returns not_connected; disconnect revokes and clears', async () => {
  const kv = new FakeKV();
  await withGoogle(async calls => {
    const orphan = await handleRequest(authed('/__calendar/sync', { method: 'POST', body: JSON.stringify({ items: [] }) }), env(kv));
    assert.equal(orphan.status, 404);

    await connect(kv);
    const off = await handleRequest(authed('/__calendar/disconnect', { method: 'POST', body: '{}' }), env(kv));
    assert.equal(off.status, 200);
    assert.equal(await kv.get('gcal:user-1'), null);
    assert.ok(calls.some(c => c.path === '/revoke'), 'Google refresh token was revoked');
  });
});

test('connect-with-refresh auto-connects after Google sign-in without the separate consent flow', async () => {
  const kv = new FakeKV();
  await withGoogle(async calls => {
    const anon = await handleRequest(new Request('https://betterquest.example/__calendar/connect-with-refresh', {
      method: 'POST', body: JSON.stringify({ refreshToken: 'refresh-1' }),
    }), env(kv));
    assert.equal(anon.status, 401);

    const connected = await handleRequest(authed('/__calendar/connect-with-refresh', {
      method: 'POST', body: JSON.stringify({ refreshToken: 'refresh-1' }),
    }), env(kv));
    assert.equal(connected.status, 200);
    const payload = await connected.json() as { ok: boolean; calendarId: string };
    assert.equal(payload.ok, true);
    assert.equal(payload.calendarId, 'cal-1');
    const stored = await kv.get('gcal:user-1');
    assert.ok(stored && !stored.includes('refresh-1'), 'provider refresh token encrypted at rest');
    assert.ok(calls.some(c => c.path.endsWith('/calendars/')), 'BetterQuest calendar created on auto-connect');

    const status = await handleRequest(authed('/__calendar/status'), env(kv));
    assert.equal(((await status.json()) as { connected: boolean }).connected, true);
  });
});

test('calendar items include every cached assignment with completion from overrides and progress', () => {
  const state = emptyState();
  const pending = { ...assignment, id: 'course:x/assignment:pending', completion: 'not-completed' as const, deadline: { iso: '2026-10-09T05:00:00.000Z', label: null, timeZone: 'America/Chicago' } };
  const done = { ...assignment, id: 'course:x/assignment:done', completion: 'not-started' as const, deadline: { iso: '2026-10-08T05:00:00.000Z', label: null, timeZone: 'America/Chicago' } };
  state.cache.courses = [course];
  state.cache.assignments = [pending, done];
  state.progress = { [done.id]: { assignmentId: done.id, observedAt: '2026-10-08T00:00:00.000Z', questions: [{ id: 'q1', number: 1, answered: true, attempts: 1 }] } };
  const items = calendarItemsFromState(state);
  assert.equal(items.length, 2);
  assert.equal(items.find(i => i.id === pending.id)?.completed, false);
  assert.equal(items.find(i => i.id === done.id)?.completed, true, 'fully answered homework counts as completed');
  assert.equal(items[0].courseTitle, course.title);
});
