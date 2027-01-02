import { emailAddress, emailReminderMode } from '../src/shared/validation';

export interface ReminderKV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string, options?: { expirationTtl?: number }): Promise<void>;
  delete(key: string): Promise<void>;
  list(options: { prefix: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>;
}

export interface ReminderEnv {
  REMINDERS?: ReminderKV;
  BREVO_API_KEY?: string;
  EMAIL_FROM?: string;
}

export interface ReminderPendingItem {
  id: string;
  title: string;
  courseTitle: string;
  deadlineIso: string | null;
  deadlineLabel: string | null;
  url: string;
}

export type EmailReminderModeValue = 'due-soon' | 'daily';

export interface ReminderSubscription {
  token: string;
  email: string;
  mode: EmailReminderModeValue;
  status: 'pending' | 'confirmed';
  confirmToken?: string;
  pending: ReminderPendingItem[];
  updatedAt: string;
  /** assignmentId|deadlineIso keys already emailed in due-soon mode. */
  notified: Record<string, true>;
  lastDailyDate?: string;
}

export interface OutboundEmail { to: string; subject: string; text: string; html: string }
export type SendEmail = (env: ReminderEnv, message: OutboundEmail) => Promise<boolean>;

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_DIGEST_HOUR_UTC = 13;
const subscriptionKey = (token: string) => `reminder:${token}`;
const confirmKey = (confirmToken: string) => `confirm:${confirmToken}`;

const localAttempts = new Map<string, { count: number; resetAt: number }>();
const LOCAL_RATE_LIMIT = 10;
const LOCAL_RATE_WINDOW_MS = 60_000;

function rateLimited(request: Request): boolean {
  const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown';
  const now = Date.now();
  const current = localAttempts.get(ip);
  if (!current || current.resetAt <= now) {
    localAttempts.set(ip, { count: 1, resetAt: now + LOCAL_RATE_WINDOW_MS });
    return false;
  }
  if (current.count >= LOCAL_RATE_LIMIT) return true;
  current.count += 1;
  return false;
}

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function isQuestUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2000) return false;
  try {
    const url = new URL(value);
    return url.origin === 'https://quest.cns.utexas.edu' && url.pathname.startsWith('/student/');
  } catch { return false; }
}

function validPending(value: unknown): value is ReminderPendingItem[] {
  if (!Array.isArray(value) || value.length > 100) return false;
  return value.every(item =>
    !!item && typeof item === 'object' && !Array.isArray(item) &&
    typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 2000 &&
    typeof item.title === 'string' && item.title.trim().length > 0 && item.title.length <= 500 &&
    typeof item.courseTitle === 'string' && item.courseTitle.length <= 500 &&
    (item.deadlineIso === null || (typeof item.deadlineIso === 'string' && Number.isFinite(Date.parse(item.deadlineIso)))) &&
    (item.deadlineLabel === null || (typeof item.deadlineLabel === 'string' && item.deadlineLabel.length <= 500)) &&
    isQuestUrl(item.url));
}

function validToken(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 16 && value.length <= 200 && /^[A-Za-z0-9_-]+$/.test(value);
}

async function readSubscription(env: ReminderEnv, token: string): Promise<ReminderSubscription | null> {
  if (!env.REMINDERS) return null;
  const raw = await env.REMINDERS.get(subscriptionKey(token));
  if (!raw) return null;
  try { return JSON.parse(raw) as ReminderSubscription; } catch { return null; }
}

async function writeSubscription(env: ReminderEnv, subscription: ReminderSubscription): Promise<void> {
  await env.REMINDERS!.put(subscriptionKey(subscription.token), JSON.stringify(subscription));
}

function parseEmailAddress(value: string): { name?: string; email: string } {
  const match = value.trim().match(/^(.+?)\s*<([^>]+)>$/);
  return match ? { name: match[1].trim(), email: match[2].trim() } : { email: value.trim() };
}

/** Brevo is the shared IEXDevs sender (same setup as UTMAX/bIDA). */
export const sendViaBrevo: SendEmail = async (env, message) => {
  const apiKey = env.BREVO_API_KEY?.trim();
  const from = env.EMAIL_FROM?.trim();
  if (!apiKey || !from) return false;
  try {
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: parseEmailAddress(from),
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text,
        htmlContent: message.html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) console.warn('Reminder email rejected by Brevo', response.status);
    return response.ok;
  } catch (error) {
    console.warn('Reminder email request failed', error);
    return false;
  }
};

export function buildReminderEmail(items: ReminderPendingItem[], mode: EmailReminderModeValue): { subject: string; text: string; html: string } {
  const heading = mode === 'daily' ? 'Your pending homework' : 'Homework due within 24 hours';
  const subject = `${heading}: ${items.length} ${items.length === 1 ? 'assignment' : 'assignments'}`;
  const lines = items.map(item => {
    const when = item.deadlineIso
      ? new Date(item.deadlineIso).toLocaleString('en-US', { timeZone: 'America/Chicago' })
      : item.deadlineLabel || 'No deadline listed';
    return `${item.title}${item.courseTitle ? ` (${item.courseTitle})` : ''} — ${when}\n${item.url}`;
  });
  const text = `${heading}\n\n${lines.join('\n\n')}\n\n— BetterQuest`;
  const rows = items.map(item => {
    const when = item.deadlineIso
      ? escapeHtml(new Date(item.deadlineIso).toLocaleString('en-US', { timeZone: 'America/Chicago' }))
      : escapeHtml(item.deadlineLabel || 'No deadline listed');
    const course = item.courseTitle ? ` <span style="color:#64748b">(${escapeHtml(item.courseTitle)})</span>` : '';
    return `<li style="margin:0 0 14px"><a href="${escapeHtml(item.url)}" style="color:#1d4ed8;font-weight:600">${escapeHtml(item.title)}</a>${course}<br><span style="color:#475569;font-size:13px">${when}</span></li>`;
  }).join('');
  const html = `<div style="font-family:system-ui,sans-serif;color:#0f172a;max-width:560px;margin:0 auto;padding:24px"><h1 style="font-size:20px;margin:0 0 16px">${heading}</h1><ul style="list-style:none;padding:0;margin:0;font-size:15px;line-height:1.5">${rows}</ul><p style="color:#94a3b8;font-size:12px;margin-top:24px">— BetterQuest</p></div>`;
  return { subject, text, html };
}

function confirmationEmail(confirmUrl: string): OutboundEmail {
  const text = `Confirm your BetterQuest homework email reminders by opening this link:\n${confirmUrl}\n\nIf you did not ask for this, ignore this email — no reminders will be sent.`;
  const html = `<div style="font-family:system-ui,sans-serif;color:#0f172a;max-width:560px;margin:0 auto;padding:24px"><h1 style="font-size:20px;margin:0 0 16px">Confirm your email reminders</h1><p>Open this link to start receiving pending homework reminders:</p><p><a href="${escapeHtml(confirmUrl)}" style="color:#1d4ed8;font-weight:600">Confirm reminders</a></p><p style="color:#64748b;font-size:13px">If you did not ask for this, ignore this email — no reminders will be sent.</p></div>`;
  return { to: '', subject: 'Confirm your BetterQuest email reminders', text, html };
}

export async function handleReminderSync(request: Request, env: ReminderEnv, send: SendEmail = sendViaBrevo): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'reminders_not_configured' }, 503);
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);

  let body: { token?: unknown; email?: unknown; mode?: unknown; pending?: unknown };
  try { body = await request.json() as typeof body; } catch { return json({ ok: false, error: 'invalid_json' }, 400); }
  if (!validToken(body.token) || !emailAddress(body.email) || !emailReminderMode(body.mode) || !validPending(body.pending)) {
    return json({ ok: false, error: 'invalid_reminder_sync' }, 400);
  }

  const existing = await readSubscription(env, body.token);
  const emailChanged = !existing || existing.email !== body.email;
  const subscription: ReminderSubscription = {
    token: body.token,
    email: body.email,
    mode: body.mode,
    status: existing && !emailChanged ? existing.status : 'pending',
    // Re-confirm only when the address changes; keeping the schedule choice is not a new subscription.
    confirmToken: existing && !emailChanged ? existing.confirmToken : crypto.randomUUID(),
    pending: body.pending,
    updatedAt: new Date().toISOString(),
    notified: existing && !emailChanged ? existing.notified ?? {} : {},
    lastDailyDate: existing && !emailChanged ? existing.lastDailyDate : undefined,
  };
  await writeSubscription(env, subscription);
  if (subscription.confirmToken) await env.REMINDERS.put(confirmKey(subscription.confirmToken), subscription.token);

  if (subscription.status === 'pending' && emailChanged && subscription.confirmToken) {
    const confirmUrl = new URL(request.url);
    confirmUrl.pathname = '/__reminders/confirm';
    confirmUrl.search = `?token=${encodeURIComponent(subscription.confirmToken)}`;
    const message = confirmationEmail(confirmUrl.href);
    message.to = subscription.email;
    await send(env, message);
  }
  return json({ ok: true, status: subscription.status });
}

async function deleteSubscription(env: ReminderEnv, token: string): Promise<boolean> {
  const existing = await readSubscription(env, token);
  if (!existing) return false;
  await env.REMINDERS!.delete(subscriptionKey(token));
  if (existing.confirmToken) await env.REMINDERS!.delete(confirmKey(existing.confirmToken));
  return true;
}

export async function handleReminderUnsubscribe(request: Request, env: ReminderEnv): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'reminders_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  let token: string | null = new URL(request.url).searchParams.get('token');
  if (request.method === 'POST') {
    try {
      const body = await request.json() as { token?: unknown };
      token = validToken(body.token) ? body.token : null;
    } catch { token = null; }
  } else if (request.method !== 'GET') {
    return json({ ok: false, error: 'method_not_allowed' }, 405);
  }
  if (!token || !validToken(token)) return json({ ok: false, error: 'invalid_token' }, 400);
  await deleteSubscription(env, token);
  if (request.method === 'GET') {
    return new Response('<!doctype html><title>Unsubscribed | BetterQuest</title><p style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">You are unsubscribed from BetterQuest homework reminders.</p>', {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return json({ ok: true });
}

export async function handleReminderConfirm(request: Request, env: ReminderEnv): Promise<Response> {
  if (!env.REMINDERS) return json({ ok: false, error: 'reminders_not_configured' }, 503);
  if (rateLimited(request)) return json({ ok: false, error: 'rate_limited' }, 429);
  const confirmToken = new URL(request.url).searchParams.get('token');
  const page = (message: string) => new Response(
    `<!doctype html><title>Email reminders | BetterQuest</title><p style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">${message}</p>`,
    { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  if (!confirmToken || !validToken(confirmToken)) return page('This confirmation link is not valid.');
  const token = await env.REMINDERS.get(confirmKey(confirmToken));
  if (!token) return page('This confirmation link has expired or was already used.');
  const subscription = await readSubscription(env, token);
  if (!subscription) return page('This confirmation link has expired or was already used.');
  subscription.status = 'confirmed';
  delete subscription.confirmToken;
  await writeSubscription(env, subscription);
  await env.REMINDERS.delete(confirmKey(confirmToken));
  return page('Email reminders confirmed. Pending homework will be emailed as chosen in BetterQuest.');
}

/** Hourly cron pass. Due-soon subscriptions email once per assignment whose
 *  deadline is within the next 24 hours (overdue items count, once); daily
 *  subscriptions email the full pending list once a day at the digest hour. */
export async function runReminderSchedule(env: ReminderEnv, now: Date = new Date(), send: SendEmail = sendViaBrevo): Promise<{ sent: number; checked: number }> {
  if (!env.REMINDERS) return { sent: 0, checked: 0 };
  let sent = 0;
  let checked = 0;
  let cursor: string | undefined;
  do {
    const page = await env.REMINDERS.list(cursor ? { prefix: 'reminder:', cursor } : { prefix: 'reminder:' });
    for (const key of page.keys) {
      const raw = await env.REMINDERS.get(key.name);
      if (!raw) continue;
      let subscription: ReminderSubscription;
      try { subscription = JSON.parse(raw) as ReminderSubscription; } catch { continue; }
      if (subscription.status !== 'confirmed') continue;
      checked += 1;
      let changed = false;

      if (subscription.mode === 'due-soon') {
        const horizon = now.getTime() + DAY_MS;
        const due = subscription.pending.filter(item => {
          if (!item.deadlineIso) return false;
          const dueAt = Date.parse(item.deadlineIso);
          if (!Number.isFinite(dueAt) || dueAt > horizon) return false;
          return subscription.notified[`${item.id}|${item.deadlineIso}`] !== true;
        });
        if (due.length) {
          const message = buildReminderEmail(due, 'due-soon');
          if (await send(env, { to: subscription.email, ...message })) {
            sent += 1;
            for (const item of due) subscription.notified[`${item.id}|${item.deadlineIso}`] = true;
            changed = true;
          }
        }
      } else if (now.getUTCHours() === DAILY_DIGEST_HOUR_UTC) {
        const today = now.toISOString().slice(0, 10);
        if (subscription.pending.length && subscription.lastDailyDate !== today) {
          const message = buildReminderEmail(subscription.pending, 'daily');
          if (await send(env, { to: subscription.email, ...message })) {
            sent += 1;
            subscription.lastDailyDate = today;
            changed = true;
          }
        }
      }

      if (changed) await writeSubscription(env, subscription);
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return { sent, checked };
}
