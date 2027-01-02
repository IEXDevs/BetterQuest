import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { emailReminderSetupComplete, emptyState, type LocalState } from '../src/shared/models';
import { isCommand } from '../src/storage/commands';
import { LocalRepository } from '../src/storage/repository';
import { liveRowsMatchStored, progressFromRows, progressIsComplete } from '../src/features/assignments/progress';
import { pendingEmailItems } from '../src/features/email-reminders/pending';
import { buildReminderSyncPayload } from '../src/features/email-reminders/sync';
import { createSettingsMenu } from '../src/features/settings/menu';
import { assignmentId } from '../src/shared/identity';
import { handleRequest, type TurnstileEnv } from '../worker/index.js';
import { buildReminderEmail, remindersStateEmail, runReminderSchedule, type ReminderKV, type ReminderSubscription } from '../worker/reminders.js';
import { course, assignment, now } from './fixtures/models';

function stateWith(overrides: Partial<LocalState> = {}): LocalState {
  const state = emptyState();
  state.cache.courses = [course];
  state.cache.assignments = [assignment];
  return { ...state, ...overrides };
}

test('stored progress snapshot keeps IDs, numbers, answered flags, and attempts only', () => {
  const progress = progressFromRows('asg_1', [
    { id: 'cuaip_1', number: 1, answered: true, attempts: 1 },
    { id: 'cuaip_2', number: 2, answered: false, attempts: 0 },
    { id: 'cuaip_1', number: 1, answered: true, attempts: 1 },
  ], now);
  assert.equal(progress.questions.length, 2);
  assert.equal(progressIsComplete(progress), false);
  assert.equal(progressIsComplete(progressFromRows('asg_1', [{ id: 'cuaip_1', number: 1, answered: true, attempts: 1 }], now)), true);
  assert.equal(progressIsComplete(undefined), false);
  assert.equal(progressIsComplete(progressFromRows('asg_1', [], now)), false);
});

test('cheap live rows must match the stored snapshot exactly to be trusted', () => {
  const stored = progressFromRows('asg_1', [
    { id: 'cuaip_1', number: 1, answered: true, attempts: 2 },
    { id: 'cuaip_2', number: 2, answered: true, attempts: 1 },
    { id: 'cuaip_3', number: 3, answered: false, attempts: 0 },
  ], now);
  assert.equal(liveRowsMatchStored(stored, [
    { id: 'cuaip_1', number: 1, answered: true, attempts: 2 },
    { id: 'cuaip_3', number: 3, answered: false, attempts: 0 },
  ]), true, 'a rendered window that agrees with the snapshot is trusted');
  assert.equal(liveRowsMatchStored(stored, [
    { id: 'cuaip_1', number: 1, answered: true, attempts: 3 },
  ]), false, 'an attempt count that moved on distrusts the snapshot');
  assert.equal(liveRowsMatchStored(stored, [
    { id: 'cuaip_1', number: 1, answered: false, attempts: 2 },
  ]), false, 'an answered flag that flipped distrusts the snapshot');
  assert.equal(liveRowsMatchStored(stored, [
    { id: 'cuaip_99', number: 99, answered: true, attempts: 1 },
  ]), false, 'an unknown row distrusts the snapshot');
  assert.equal(liveRowsMatchStored(stored, []), false, 'no rendered rows cannot verify anything');
  assert.equal(liveRowsMatchStored(undefined, [{ id: 'cuaip_1', number: 1, answered: true, attempts: 1 }]), false);
});

test('progress command round-trips through storage and ignores stale snapshots', async () => {
  let raw: unknown;
  const repo = new LocalRepository({ read: async () => raw, write: async (state: LocalState) => { raw = JSON.parse(JSON.stringify(state)); } });
  await repo.execute({ kind: 'assignments:cache', snapshot: { sourceUrl: course.url, observedAt: now, courses: [course], assignments: [assignment] } });
  const progress = progressFromRows(assignment.id, [{ id: 'cuaip_1', number: 1, answered: true, attempts: 1 }], now);
  assert.equal(isCommand({ kind: 'assignment:progress:set', progress }), true);
  const saved = await repo.execute({ kind: 'assignment:progress:set', progress });
  assert.deepEqual(saved.progress?.[assignment.id], progress);
  const stale = progressFromRows(assignment.id, [{ id: 'cuaip_1', number: 1, answered: false, attempts: 0 }], '2026-10-01T00:00:00.000Z');
  const afterStale = await repo.execute({ kind: 'assignment:progress:set', progress: stale });
  assert.equal(afterStale.progress?.[assignment.id]?.questions[0].answered, true, 'an older snapshot never regresses a newer one');
  const smuggled = { ...progress, questions: [{ ...progress.questions[0], value: '3' }] };
  assert.equal(isCommand({ kind: 'assignment:progress:set', progress: smuggled }), false, 'answer values have no place in stored progress');
});

test('email reminder preferences validate, keep their token per address, and clear on empty', async () => {
  let raw: unknown;
  const repo = new LocalRepository({ read: async () => raw, write: async (state: LocalState) => { raw = JSON.parse(JSON.stringify(state)); } });
  assert.equal(isCommand({ kind: 'email-reminders:set', email: 'not-an-email', mode: 'daily' }), false);
  assert.equal(isCommand({ kind: 'email-reminders:set', email: 'sam@example.edu', mode: 'weekly' }), false);
  const on = await repo.execute({ kind: 'email-reminders:set', email: 'sam@example.edu', mode: 'due-soon' });
  const token = on.preferences.emailReminders?.token;
  assert.ok(token && token.length >= 16);
  const modeChanged = await repo.execute({ kind: 'email-reminders:set', email: 'sam@example.edu', mode: 'daily' });
  assert.equal(modeChanged.preferences.emailReminders?.token, token, 'changing only the schedule keeps the credential');
  assert.equal(modeChanged.preferences.emailReminders?.mode, 'daily');
  const addressChanged = await repo.execute({ kind: 'email-reminders:set', email: 'other@example.edu', mode: 'daily' });
  assert.notEqual(addressChanged.preferences.emailReminders?.token, token, 'a new address gets a new credential');
  const off = await repo.execute({ kind: 'email-reminders:set', email: '', mode: 'daily' });
  assert.equal(off.preferences.emailReminders, undefined);
  assert.equal(off.preferences.emailRemindersSkipped, true, 'turning reminders off settles the setup prompt');

  assert.equal(isCommand({ kind: 'email-reminders:skip' }), true);
  const skipped = await repo.execute({ kind: 'email-reminders:skip' });
  assert.equal(skipped.preferences.emailRemindersSkipped, true);
  assert.equal(emailReminderSetupComplete(skipped.preferences), true);
  assert.equal(emailReminderSetupComplete(emptyState().preferences), false);
  const backOn = await repo.execute({ kind: 'email-reminders:set', email: 'sam@example.edu', mode: 'due-soon' });
  assert.equal(backOn.preferences.emailRemindersSkipped, undefined, 'saving an address un-settles the skipped choice');
});

test('pending email items exclude completed, manually done, fully answered, and unknown-status work', () => {
  const dueSoon = { ...assignment, id: assignmentId(course.id, 'due-soon'), sourceId: 'due-soon', title: 'Due soon HW', completion: 'not-completed' as const, deadline: { iso: '2026-10-09T05:00:00.000Z', label: null, timeZone: 'America/Chicago' } };
  const farOut = { ...assignment, id: assignmentId(course.id, 'far'), sourceId: 'far', title: 'Far HW', completion: 'in-progress' as const, deadline: { iso: '2026-10-20T05:00:00.000Z', label: null, timeZone: 'America/Chicago' } };
  const answered = { ...assignment, id: assignmentId(course.id, 'answered'), sourceId: 'answered', title: 'Answered HW', completion: 'not-completed' as const };
  const manual = { ...assignment, id: assignmentId(course.id, 'manual'), sourceId: 'manual', title: 'Manual HW', completion: 'not-started' as const };
  const progress = { [answered.id]: progressFromRows(answered.id, [{ id: 'cuaip_1', number: 1, answered: true, attempts: 1 }], now) };
  const state = stateWith({
    cache: { courses: [course], assignments: [dueSoon, farOut, answered, manual, assignment], pages: [], refreshRequestedAt: null },
    completionOverrides: { [manual.id]: true },
    progress,
  });
  const items = pendingEmailItems(state);
  assert.deepEqual(items.map(item => item.title), ['Due soon HW', 'Far HW']);
  assert.equal(items[0].courseTitle, course.title);
  assert.equal(items[0].url, dueSoon.url);
});

test('no email preferences means no sync payload', () => {
  assert.equal(buildReminderSyncPayload(stateWith()), null);
  const on = stateWith({ preferences: { theme: 'system', emailReminders: { email: 'sam@example.edu', mode: 'daily', token: 'token-value-123456' } } });
  const payload = buildReminderSyncPayload(on);
  assert.equal(payload?.mode, 'daily');
  assert.equal(payload?.token, 'token-value-123456');
});

test('settings menu saves email reminders and can turn them off', async () => {
  const dom = new JSDOM('<nav><div id="host"><button>BetterQuest</button></div></nav>', { url: 'https://quest.cns.utexas.edu/student/courses', pretendToBeVisual: true });
  const host = dom.window.document.querySelector<HTMLElement>('#host')!;
  const trigger = host.querySelector('button')!;
  let raw: LocalState | undefined;
  const listeners = new Set<() => void>();
  const repo = new LocalRepository({ read: async () => raw, write: async (state: LocalState) => { raw = structuredClone(state); listeners.forEach(l => l()); } });
  const menu = createSettingsMenu(host, trigger, command => repo.execute(command), listener => { listeners.add(listener); return () => listeners.delete(listener); });
  try {
    menu.open();
    await new Promise(resolve => setTimeout(resolve, 30));
    const shadow = host.querySelector('span')!.shadowRoot!;
    const input = shadow.querySelector<HTMLInputElement>('.email-input')!;
    const dailyToggle = shadow.querySelector<HTMLInputElement>('.daily-toggle')!;
    const save = [...shadow.querySelectorAll('button')].find(b => b.textContent === 'Save email reminders')!;
    assert.ok(input && dailyToggle && save, 'email controls are in the menu');
    assert.equal(dailyToggle.getAttribute('role'), 'switch');
    input.value = 'sam@example.edu';
    dailyToggle.checked = true;
    save.click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(raw?.preferences.emailReminders?.email, 'sam@example.edu');
    assert.equal(raw?.preferences.emailReminders?.mode, 'daily');
    const off = [...shadow.querySelectorAll('button')].find(b => b.textContent?.startsWith('Turn off'))!;
    off.click();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(raw?.preferences.emailReminders, undefined);
  } finally { menu.dispose(); dom.window.close(); }
});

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

function reminderEnv(kv: FakeKV): TurnstileEnv {
  return {
    ASSETS: { fetch: async () => new Response('site', { headers: { 'content-type': 'text/html' } }) },
    REMINDERS: kv,
    BREVO_API_KEY: 'test-key',
    EMAIL_FROM: 'BetterQuest Notifications <betterquest@iexdevs.com>',
  };
}

const pendingItem = (id: string, deadlineIso: string | null) => ({
  id, title: `HW ${id}`, courseTitle: 'M 408D', deadlineIso, deadlineLabel: null,
  url: `https://quest.cns.utexas.edu/student/instances/route?instance=${id}`,
});

async function withCapturedMail(run: (sent: { to: string[]; subject: string }[]) => Promise<void>) {
  const original = globalThis.fetch;
  const sent: { to: string[]; subject: string }[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string> | undefined;
    assert.equal(headers?.['api-key'], 'test-key', 'mail goes through Brevo with its API key');
    const body = JSON.parse(String(init?.body)) as { to: { email: string }[]; subject: string; sender: { email: string; name?: string }; replyTo?: { email?: string } };
    assert.equal(body.sender.email, 'betterquest@iexdevs.com');
    assert.equal(body.sender.name, 'BetterQuest Notifications');
    assert.equal((body as { replyTo?: { email?: string } }).replyTo?.email, 'admin@iexdevs.com', 'replies route to the monitored admin inbox, not the unmonitored sender');
    sent.push({ to: body.to.map(recipient => recipient.email), subject: body.subject });
    return new Response(JSON.stringify({ id: 'mail-1' }), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
  try { await run(sent); } finally { globalThis.fetch = original; }
}

test('worker stores a subscription pending confirmation, then sends due-soon mail once per assignment', async () => {
  const kv = new FakeKV();
  const env = reminderEnv(kv);
  const token = 'install-token-1234567890';
  await withCapturedMail(async sent => {
    const sync = await handleRequest(new Request('https://betterquest.example/__reminders/sync', {
      method: 'POST',
      body: JSON.stringify({ token, email: 'sam@example.edu', mode: 'due-soon', pending: [pendingItem('a1', '2026-10-08T20:00:00.000Z'), pendingItem('a2', '2026-11-01T20:00:00.000Z')] }),
    }), env);
    assert.equal(sync.status, 200);
    assert.deepEqual(await sync.json(), { ok: true, status: 'pending' });
    assert.equal(sent.length, 1, 'a fresh address gets one confirmation email');
    assert.match(sent[0].subject, /Confirm/);

    const stored = JSON.parse((await kv.get(`reminder:${token}`))!) as ReminderSubscription;
    assert.equal(stored.status, 'pending');
    const confirm = await handleRequest(new Request(`https://betterquest.example/__reminders/confirm?token=${stored.confirmToken}`), env);
    assert.equal(confirm.status, 200);
    assert.match(await confirm.text(), /confirmed/);

    const before = sent.length;
    const first = await runReminderSchedule(env, new Date('2026-10-08T18:00:00Z'));
    assert.equal(first.sent, 1, 'only the assignment due within 24 hours is emailed');
    assert.match(sent[before].subject, /24 hours/);
    const second = await runReminderSchedule(env, new Date('2026-10-08T19:00:00Z'));
    assert.equal(second.sent, 0, 'the same assignment is not emailed twice');
  });
});

test('worker daily digest sends the full pending list once a day', async () => {
  const kv = new FakeKV();
  const env = reminderEnv(kv);
  const token = 'install-token-0987654321';
  await withCapturedMail(async sent => {
    await handleRequest(new Request('https://betterquest.example/__reminders/sync', {
      method: 'POST',
      body: JSON.stringify({ token, email: 'sam@example.edu', mode: 'daily', pending: [pendingItem('a1', '2026-10-20T20:00:00.000Z'), pendingItem('a2', null)] }),
    }), env);
    const stored = JSON.parse((await kv.get(`reminder:${token}`))!) as ReminderSubscription;
    await handleRequest(new Request(`https://betterquest.example/__reminders/confirm?token=${stored.confirmToken}`), env);

    const morning = await runReminderSchedule(env, new Date('2026-10-08T12:00:00Z'));
    assert.equal(morning.sent, 0, 'the digest waits for its hour');
    const digest = await runReminderSchedule(env, new Date('2026-10-08T13:00:00Z'));
    assert.equal(digest.sent, 1);
    assert.match(sent.at(-1)!.subject, /pending homework: 2 assignments/);
    const again = await runReminderSchedule(env, new Date('2026-10-08T13:30:00Z'));
    assert.equal(again.sent, 0, 'one digest per day per subscriber');
  });
});

test('a verified stored complete snapshot skips the full table expansion on load', async () => {
  const { createPdfAssessmentWorkspace } = await import('../src/features/assessment/workspace.js');
  const dom = new JSDOM('<main id="main-content"><div id="target">' +
    '<div id="pdf-frame"><div id="presentation-pdf-frame"><iframe title="Assignment PDF" src="/student/images/problem_pdf?instance=courseuserassignment_1"></iframe></div></div>' +
    '<div id="view-responses-table-id"><table id="instance-table-courseuserassignment_1"><tbody>' +
    '<tr data-id="cuaip_1"><td>1.</td><td><select name="response"><option value="1" selected>1</option></select></td><td class="status">Submitted</td><td class="previous">1 / 1</td><td></td></tr>' +
    '<tr data-id="cuaip_2"><td>2.</td><td><select name="response"><option value="2" selected>2</option></select></td><td class="status">Submitted</td><td class="previous">1 / 1</td><td></td></tr>' +
    '</tbody></table></div></div></main>', {
    url: 'https://quest.cns.utexas.edu/student/instances/show?instance=courseuserassignment_1',
    pretendToBeVisual: true,
  });
  const doc = dom.window.document;
  const root = doc.querySelector<HTMLElement>('#target')!;
  let pageLength = 10;
  let drawCalls = 0;
  const api: { page: { len: (...args: number[]) => unknown; draw: () => unknown }; draw: () => unknown } = {
    page: {
      len: (...args: number[]) => {
        if (args.length) { pageLength = args[0]; return api; }
        return pageLength;
      },
      draw: () => { drawCalls += 1; pageLength = -1; return api; },
    },
    draw: () => { drawCalls += 1; pageLength = -1; return api; },
  };
  (dom.window as unknown as { jQuery: unknown }).jQuery = () => ({ DataTable: () => api });
  const storedRow = (id: string, number: number, attempts: number) => ({ id, number, answered: true, attempts });
  const commandsRun: { kind: string }[] = [];
  let progressAttempts = 1;
  const workspace = createPdfAssessmentWorkspace(root, {
    run: async (cmd: { kind: string }) => {
      commandsRun.push(cmd);
      if (cmd.kind === 'state:read') {
        return {
          bookmarks: [],
          cache: { courses: [{ id: 'c1', sourceId: 'unique:1', title: 'Course', url: course.url }], assignments: [{ id: 'asg_1', sourceId: 'courseuserassignment_1', courseId: 'c1', title: 'HW 1', url: assignment.url, deadline: { iso: null, label: null, timeZone: null }, completion: 'not-completed', kind: 'homework', historical: null }] },
          progress: { asg_1: { assignmentId: 'asg_1', questions: [storedRow('cuaip_1', 1, progressAttempts), storedRow('cuaip_2', 2, progressAttempts)], observedAt: now } },
        };
      }
      return {};
    },
    createPdfViewer: container => {
      const element = doc.createElement('section');
      container.append(element);
      return {
        element, ready: Promise.resolve(true),
        setSelected() {}, setFullscreen() {}, setAnsweredQuestions() {}, setOptionMaximums() {},
        setNumericResponses() {}, setFreeResponses() {}, setCorrectAnswers() {},
        markWrong() {}, celebrate() {}, announce() {}, scrollToQuestion() {}, dispose() { element.remove(); },
      };
    },
  });
  try {
    await new Promise(resolve => setTimeout(resolve, 30));
    workspace.reconcile();
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(drawCalls, 0, 'verified stored progress must not expand the virtualized table');
    assert.equal(commandsRun.some(c => c.kind === 'assignment:progress:set'), false, 'a trusted read does not rewrite the snapshot');
    assert.equal(commandsRun.some(c => c.kind === 'assignment:completion:set'), true, 'stored completion still marks the assignment done');

    commandsRun.length = 0;
    progressAttempts = 5;
    workspace.dispose();
    const second = createPdfAssessmentWorkspace(root, {
      run: async (cmd: { kind: string }) => {
        commandsRun.push(cmd);
        if (cmd.kind === 'state:read') {
          return {
            bookmarks: [],
            cache: { courses: [{ id: 'c1', sourceId: 'unique:1', title: 'Course', url: course.url }], assignments: [{ id: 'asg_1', sourceId: 'courseuserassignment_1', courseId: 'c1', title: 'HW 1', url: assignment.url, deadline: { iso: null, label: null, timeZone: null }, completion: 'not-completed', kind: 'homework', historical: null }] },
            progress: { asg_1: { assignmentId: 'asg_1', questions: [storedRow('cuaip_1', 1, progressAttempts), storedRow('cuaip_2', 2, progressAttempts)], observedAt: now } },
          };
        }
        return {};
      },
      createPdfViewer: container => {
        const element = doc.createElement('section');
        container.append(element);
        return {
          element, ready: Promise.resolve(true),
          setSelected() {}, setFullscreen() {}, setAnsweredQuestions() {}, setOptionMaximums() {},
          setNumericResponses() {}, setFreeResponses() {}, setCorrectAnswers() {},
          markWrong() {}, celebrate() {}, announce() {}, scrollToQuestion() {}, dispose() { element.remove(); },
        };
      },
    });
    try {
      second.reconcile();
      await new Promise(resolve => setTimeout(resolve, 30));
      assert.equal(drawCalls, 1, 'a snapshot that disagrees with the page forces the full expansion');
      assert.equal(commandsRun.some(c => c.kind === 'assignment:progress:set'), true, 'the full read refreshes the stored snapshot');
    } finally { second.dispose(); }
  } finally {
    workspace.dispose();
    dom.window.close();
  }
});

test('reminder emails carry the IEXDevs tools footer, unsubscribe link, and help line', () => {
  const built = buildReminderEmail(
    [pendingItem('a1', '2026-10-09T05:00:00.000Z')],
    'due-soon',
    new Date('2026-10-08T18:00:00Z'),
    'https://betterquest.iexdevs.com/__reminders/unsubscribe?token=tok123',
  );
  assert.match(built.html, /More from IEXDevs/);
  assert.match(built.html, /iex-banner\.gif/);
  assert.match(built.html, /Plan courses/);
  assert.match(built.html, /https:\/\/utmax\.tech/);
  assert.match(built.html, /https:\/\/bida\.iexdevs\.com/);
  assert.match(built.html, /Unsubscribe/);
  assert.match(built.html, /href="https:\/\/iexdevs\.com"/);
  assert.match(built.html, /Privacy Policy/);
  assert.match(built.html, /admin@iexdevs\.com/);
  assert.match(built.text, /More from IEXDevs:/);
  const on = remindersStateEmail('on', 'daily', 'sam@example.edu');
  assert.equal(on.subject, 'Email reminders on');
  assert.match(on.text, /digest email a day/);
  assert.equal(on.replyTo, 'admin@iexdevs.com');
  const off = remindersStateEmail('off', 'due-soon', 'sam@example.edu');
  assert.equal(off.subject, 'Email reminders turned off');
  assert.match(off.html, /More from IEXDevs/);
});

test('worker rejects malformed syncs, degrades without KV, and unsubscribe deletes the subscription', async () => {
  const kv = new FakeKV();
  const env = reminderEnv(kv);
  const bad = await handleRequest(new Request('https://betterquest.example/__reminders/sync', {
    method: 'POST',
    body: JSON.stringify({ token: 'short', email: 'sam@example.edu', mode: 'daily', pending: [] }),
  }), env);
  assert.equal(bad.status, 400);

  const unconfigured = await handleRequest(new Request('https://betterquest.example/__reminders/sync', {
    method: 'POST',
    body: JSON.stringify({ token: 'install-token-1234567890', email: 'sam@example.edu', mode: 'daily', pending: [] }),
  }), { ASSETS: env.ASSETS });
  assert.equal(unconfigured.status, 503);

  await withCapturedMail(async () => {
    const token = 'install-token-1234567890';
    await handleRequest(new Request('https://betterquest.example/__reminders/sync', {
      method: 'POST',
      body: JSON.stringify({ token, email: 'sam@example.edu', mode: 'due-soon', pending: [] }),
    }), env);
    assert.ok(await kv.get(`reminder:${token}`));
    const off = await handleRequest(new Request('https://betterquest.example/__reminders/unsubscribe', {
      method: 'POST', body: JSON.stringify({ token }),
    }), env);
    assert.equal(off.status, 200);
    assert.equal(await kv.get(`reminder:${token}`), null);
  });
});
