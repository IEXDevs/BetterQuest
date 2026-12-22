import { test } from 'node:test';
import assert from 'node:assert/strict';
import { course, assignment, question, now } from './fixtures/models';
import type { Command } from '../src/storage/commands';
import type { CommandResponse } from '../src/shared/messages';
import { STORAGE_KEY } from '../src/storage/repository';
import { INSTALL_THANK_YOU_URL, UNINSTALL_CONFIRMATION_URL } from '../src/shared/site';

test('real background handler validates senders/payloads, persists locally, and notifies subscribers', async () => {
  const previous = globalThis.chrome;
  const id = 'fixture-extension-id';
  let listener: (message: unknown, sender: chrome.runtime.MessageSender, reply: (value: unknown) => void) => unknown;
  let external: typeof listener;
  let toolbarClick: () => void;
  let isOnToolbar = false;
  let connection: (port: chrome.runtime.Port) => void;
  let installHandler: ((details: chrome.runtime.InstalledDetails) => void) | undefined;
  let uninstallUrl = '';
  let raw: Record<string, unknown> = {};
  let accessLevel = '';
  const notifications: unknown[] = [];
  const disconnects: (() => void)[] = [];
  const sender = { id, url: course.url };
  const tabs: { id: number; url: string }[] = [];
  let nextTabId = 10;
  const fakeChrome = {
    action: {
      onClicked: { addListener: (fn: () => void) => { toolbarClick = fn; } },
      getUserSettings: async () => ({ isOnToolbar }),
    },
    runtime: { id,
      onMessageExternal: { addListener: (fn: typeof listener) => { external = fn; } }, getManifest: () => ({ version: '1.0' }), onMessage: { addListener: (fn: typeof listener) => { listener = fn; } },
      onConnect: { addListener: (fn: typeof connection) => { connection = fn; } },
      onInstalled: { addListener: (fn: typeof installHandler) => { installHandler = fn; } },
      setUninstallURL: (url: string, callback?: () => void) => { uninstallUrl = url; callback?.(); },
      lastError: undefined },
    storage: { local: {
      setAccessLevel: async (options: { accessLevel: string }) => { accessLevel = options.accessLevel; },
      get: async (key: string) => ({ [key]: raw[key] }),
      set: async (values: Record<string, unknown>) => { raw = { ...raw, ...structuredClone(values) }; },
    } },
    tabs: {
      create: async ({ url }: { url: string; active?: boolean }) => {
        const tab = { id: nextTabId++, url };
        tabs.push(tab);
        return tab;
      },
      remove: async (tabId: number) => {
        const index = tabs.findIndex(tab => tab.id === tabId);
        if (index >= 0) tabs.splice(index, 1);
      },
    },
  };
  globalThis.chrome = fakeChrome as unknown as typeof chrome;
  try {
    await import('../src/background/index');
    assert.equal(accessLevel, 'TRUSTED_CONTEXTS');
    assert.equal(uninstallUrl, UNINSTALL_CONFIRMATION_URL);
    installHandler?.({ reason: 'update' } as chrome.runtime.InstalledDetails);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(tabs.length, 0);
    installHandler?.({ reason: 'install' } as chrome.runtime.InstalledDetails);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0]?.url, INSTALL_THANK_YOU_URL);
    tabs.length = 0;
    toolbarClick!();
    assert.equal(tabs[0]?.url, 'https://quest.cns.utexas.edu/student/');
    tabs.length = 0;
    const installPage = { url: INSTALL_THANK_YOU_URL, frameId: 0 };
    const reject = () => assert.fail('Only the install page may request pin status');
    external!('betterquest:toolbar', { ...installPage, url: UNINSTALL_CONFIRMATION_URL }, reject);
    external!('betterquest:toolbar', { ...installPage, frameId: 3 }, reject);
    external!('betterquest:toolbar', { ...installPage, id: 'foreign' }, reject);
    external!({ kind: 'state:read' }, installPage, reject);
    for (isOnToolbar of [false, true]) {
      const status = await new Promise(resolve => {
        assert.equal(external!('betterquest:toolbar', installPage, resolve), true);
      });
      assert.deepEqual(status, { pinned: isOnToolbar });
    }
    const replies: unknown[] = [];
    listener!({ type: 'betterquest:ping' }, { id: 'foreign', url: course.url }, value => replies.push(value));
    listener!({ type: 'betterquest:ping' }, { id, url: 'https://elsewhere.example/student/' }, value => replies.push(value));
    assert.equal(replies.length, 0);
    listener!({ type: 'betterquest:ping' }, sender, value => replies.push(value));
    assert.deepEqual(replies[0], { type: 'betterquest:pong', version: '1.0' });
    listener!({ type: 'betterquest:command', command: { kind: 'theme:set', preference: 'bad' } }, sender, value => replies.push(value));
    assert.equal((replies[1] as CommandResponse).ok, false);
    let disconnected = false;
    connection!({ name: 'betterquest:changes', sender: { id: 'foreign', url: course.url }, disconnect: () => { disconnected = true; } } as unknown as chrome.runtime.Port);
    assert.equal(disconnected, true);
    connection!({ name: 'betterquest:changes', sender, postMessage: (value: unknown) => notifications.push(value), onDisconnect: { addListener: (fn: () => void) => disconnects.push(fn) } } as unknown as chrome.runtime.Port);
    function send(command: Command): Promise<CommandResponse> {
      return new Promise(resolve => {
        const keepAlive = listener!({ type: 'betterquest:command', command }, sender, value => resolve(value as CommandResponse));
        assert.equal(keepAlive, true);
      });
    }
    const [theme, bookmark] = await Promise.all([
      send({ kind: 'theme:set', preference: 'dark' }),
      send({ kind: 'bookmarks:put', bookmark: { id: question.id, course, assignment, question, note: 'Fixture note', createdAt: now, updatedAt: now } }),
    ]);
    assert.equal(theme.ok, true); assert.equal(bookmark.ok, true);
    const read = await send({ kind: 'state:read' });
    assert.equal(read.ok, true);
    if (read.ok) { assert.equal(read.state.preferences.theme, 'dark'); assert.equal(read.state.bookmarks.length, 1); }
    assert.ok(raw[STORAGE_KEY]); assert.equal(notifications.length, 2);
    disconnects[0]();
    await send({ kind: 'theme:set', preference: 'light' }); assert.equal(notifications.length, 2);

    // Course sync opens a background tab, waits for a scanned page, then closes it.
    const syncCourseUrl = 'https://quest.cns.utexas.edu/student/courses/show?course=3491354';
    const syncCourseId = course.id;
    const syncPromise = new Promise<{ ok: boolean; result?: string }>(resolve => {
      const keepAlive = listener!(
        { type: 'betterquest:sync-course', courseId: syncCourseId, url: syncCourseUrl },
        sender,
        value => resolve(value as { ok: boolean; result?: string }),
      );
      assert.equal(keepAlive, true);
    });
    for (let i = 0; i < 40 && tabs.length === 0; i++) await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(tabs.length, 1);
    assert.equal(tabs[0]?.url, syncCourseUrl);
    // Simulate the content script caching a fresh course scan after the tab opens.
    await send({
      kind: 'assignments:cache',
      snapshot: {
        sourceUrl: syncCourseUrl,
        observedAt: new Date().toISOString(),
        courses: [course],
        assignments: [assignment],
        scannedCourseIds: [syncCourseId],
      },
    });
    const syncResult = await syncPromise;
    assert.equal(syncResult.ok, true);
    assert.equal(syncResult.result, 'ok');
    assert.equal(tabs.length, 0, 'Sync tab closes after the course is scanned');
  } finally { globalThis.chrome = previous; }
});
