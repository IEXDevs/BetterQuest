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
  /** Inbox replies land in. betterquest@ itself is unmonitored, so replies
   *  route to the central IEXDevs admin address by default. */
  EMAIL_REPLY_TO?: string;
  SITE_ORIGIN?: string;
}

const SITE_ORIGIN_DEFAULT = 'https://betterquest.iexdevs.com';

export const IEXDEV_TOOLS = [
  { name: 'UTMAX', logo: 'https://betterquest.iexdevs.com/email/utmax-logo.png', logoHeight: 30, letter: 'U', color: '#4f46e5', url: 'https://utmax.tech', category: 'Plan courses', description: 'Course planning and registration help.' },
  { name: 'bIDA', logo: 'https://betterquest.iexdevs.com/email/bida-logo.png', logoHeight: 38, letter: 'b', color: '#0891b2', url: 'https://bida.iexdevs.com', category: 'Audit your degree', description: 'See how completed courses count toward your degree.' },
  { name: 'UTMap', logo: 'https://betterquest.iexdevs.com/email/utmap-logo.png', logoHeight: 38, letter: 'M', color: '#d97706', url: 'https://utmap.app', category: 'Navigate campus', description: 'Maps, routes, and places around UT Austin.' },
  { name: 'BetterQuest', logo: 'https://betterquest.iexdevs.com/email/betterquest-logo.png', logoHeight: 38, letter: 'B', color: '#111827', url: 'https://betterquest.iexdevs.com', category: 'Track homework', description: 'Deadlines, streaks, and reminders for every course.' },
] as const;

function toolCardHtml(tool: (typeof IEXDEV_TOOLS)[number]): string {
  return `<div style="border:1px solid #e4e4e7;border-radius:14px;padding:18px 12px 16px;background:#ffffff;height:100%">
      <a href="${tool.url}" style="text-decoration:none;color:#27272a;display:block">
        <div style="font-size:15px;font-weight:700;color:#09090b">${tool.category}</div>
        <div style="font-size:12.5px;line-height:1.5;color:#71717a;margin-top:4px">${tool.description}</div>
        <div style="margin-top:14px">
          <img src="${tool.logo}" alt="" height="${tool.logoHeight}" style="height:${tool.logoHeight}px;width:auto;max-width:150px;vertical-align:middle;border:0">
          <span style="vertical-align:middle;margin-left:8px;font-size:14px;font-weight:650;color:#27272a">${tool.name}</span>
        </div>
      </a>
    </div>`;
}

export function toolsFooterHtml(unsubscribeUrl?: string): string {
  const rows = [IEXDEV_TOOLS.slice(0, 2), IEXDEV_TOOLS.slice(2)].map(pair =>
    `<tr>${pair.map(tool => `<td width="50%" valign="top" style="padding:6px">${toolCardHtml(tool)}</td>`).join('')}</tr>`,
  ).join('');
  void unsubscribeUrl;
  return `<div style="margin-top:28px;text-align:center">
      <div style="height:1px;background:linear-gradient(90deg,transparent,#d4d4d8 18%,#d4d4d8 82%,transparent)"></div>
      <div style="font-size:20px;font-weight:750;color:#09090b;margin-top:18px">More from IEXDevs</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:0;margin-top:14px">${rows}</table>
    </div>`;
}

const PRIVACY_URL = 'https://betterquest.iexdevs.com/privacy';

export function legalFooterHtml(unsubscribeUrl?: string): string {
  const unsubscribe = unsubscribeUrl
    ? ` · <a href="${escapeHtml(unsubscribeUrl)}" style="color:#71717a;text-decoration:underline;text-underline-offset:2px">Unsubscribe</a>`
    : '';
  return `<p style="margin:16px 0 0;font-size:12px;line-height:1.6;color:#71717a"><a href="https://iexdevs.com" style="color:#71717a;text-decoration:underline;text-underline-offset:2px">iexdevs.com</a> · <a href="${PRIVACY_URL}" style="color:#71717a;text-decoration:underline;text-underline-offset:2px">Privacy Policy</a>${unsubscribe}</p>`;
}

export function legalFooterText(unsubscribeUrl?: string): string {
  return `iexdevs.com: https://iexdevs.com\nPrivacy Policy: ${PRIVACY_URL}${unsubscribeUrl ? `\nUnsubscribe: ${unsubscribeUrl}` : ''}`;
}

export function toolsFooterText(): string {
  const lines = IEXDEV_TOOLS.map(tool => `${tool.category} — ${tool.name}: ${tool.url}`).join('\n');
  return `More from IEXDevs:\n${lines}`;
}

export const DEFAULT_REPLY_TO = 'admin@iexdevs.com';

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

export interface OutboundEmail { to: string; subject: string; text: string; html: string; replyTo?: string }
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

export function escapeHtml(value: string): string {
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
    const replyTo = parseEmailAddress(message.replyTo?.trim() || env.EMAIL_REPLY_TO?.trim() || DEFAULT_REPLY_TO);
    const response = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: parseEmailAddress(from),
        to: [{ email: message.to }],
        replyTo,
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

const HELP_LINE_HTML = `Questions? Reply to this email — it goes to <a href="mailto:${DEFAULT_REPLY_TO}" style="color:#09090b;text-decoration:underline;text-underline-offset:2px">${DEFAULT_REPLY_TO}</a>.`;
const HELP_LINE_TEXT = `Questions? Reply to this email — it goes to ${DEFAULT_REPLY_TO}.`;

function dueLabel(item: ReminderPendingItem, now: Date): { label: string; tone: string } {
  if (!item.deadlineIso) return { label: item.deadlineLabel || 'No deadline listed', tone: '#71717a' };
  const due = Date.parse(item.deadlineIso);
  if (!Number.isFinite(due)) return { label: item.deadlineLabel || 'No deadline listed', tone: '#71717a' };
  const diffMs = due - now.getTime();
  const day = 24 * 60 * 60 * 1000;
  if (diffMs < 0) {
    const overdueDays = Math.floor(-diffMs / day);
    return { label: overdueDays >= 1 ? `Overdue by ${overdueDays} ${overdueDays === 1 ? 'day' : 'days'}` : 'Overdue today', tone: '#dc2626' };
  }
  if (diffMs < day) return { label: 'Due within 24 hours', tone: '#b45309' };
  const days = Math.floor(diffMs / day);
  return { label: days === 1 ? 'Due tomorrow' : `Due in ${days} days`, tone: '#3f3f46' };
}

function deadlineText(item: ReminderPendingItem): string {
  return item.deadlineIso
    ? new Date(item.deadlineIso).toLocaleString('en-US', { timeZone: 'America/Chicago' })
    : item.deadlineLabel || 'No deadline listed';
}

export function buildReminderEmail(items: ReminderPendingItem[], mode: EmailReminderModeValue, now: Date = new Date(), unsubscribeUrl?: string): { subject: string; text: string; html: string } {
  const heading = mode === 'daily' ? 'Your pending homework' : 'Homework due within 24 hours';
  const subject = `${heading}: ${items.length} ${items.length === 1 ? 'assignment' : 'assignments'}`;
  const lines = items.map(item => {
    const when = item.deadlineIso ? `${dueLabel(item, now).label} · ${deadlineText(item)}` : deadlineText(item);
    return `${item.title}${item.courseTitle ? ` (${item.courseTitle})` : ''}\n${when}\n${item.url}`;
  });
  const text = `BetterQuest Notifications\n\n${heading}\n\n${lines.join('\n\n')}\n\n${HELP_LINE_TEXT}\nYou’re receiving this because you turned on homework email reminders in BetterQuest. Turn them off anytime in BetterQuest settings on Quest.\n\n${toolsFooterText()}\n\n${legalFooterText(unsubscribeUrl)}`;
  const rows = items.map(item => {
    const due = dueLabel(item, now);
    const course = item.courseTitle ? `<span style="color:#71717a;font-size:13px"> · ${escapeHtml(item.courseTitle)}</span>` : '';
    return `<div style="padding:16px 0;border-top:1px solid #ececee">
      <a href="${escapeHtml(item.url)}" style="color:#09090b;font-size:16px;font-weight:650;text-decoration:underline;text-underline-offset:3px">${escapeHtml(item.title)}</a>${course}
      <div style="margin-top:4px;font-size:13px"><span style="color:${due.tone};font-weight:650">${escapeHtml(due.label)}</span><span style="color:#71717a"> · ${escapeHtml(deadlineText(item))}</span></div>
    </div>`;
  }).join('');
  const html = `<div style="background:#f4f4f5;padding:28px 12px;font-family:system-ui,-apple-system,sans-serif">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;padding:28px 26px;color:#09090b">
      <img src="https://betterquest.iexdevs.com/email/iex-banner.gif" alt="IEXDevs" width="504" style="display:block;width:100%;height:auto;border-radius:12px;margin:0 0 20px">
      <div style="font-size:13px;font-weight:700;letter-spacing:.02em;color:#71717a">BetterQuest Notifications</div>
      <h1 style="font-size:20px;line-height:1.3;margin:10px 0 6px">${heading}</h1>
      <div style="margin-top:4px">${rows}</div>
      <p style="margin:20px 0 0;padding-top:16px;border-top:1px solid #ececee;color:#52525b;font-size:13px;line-height:1.55">${HELP_LINE_HTML}</p>
      <p style="margin:10px 0 0;color:#a1a1aa;font-size:12px;line-height:1.55">You’re receiving this because you turned on homework email reminders in BetterQuest. Turn them off anytime in BetterQuest settings on Quest.</p>
      ${toolsFooterHtml()}
      ${legalFooterHtml(unsubscribeUrl)}
    </div>
  </div>`;
  return { subject, text, html };
}

function confirmationEmail(confirmUrl: string): OutboundEmail {
  const text = `Confirm your BetterQuest homework email reminders by opening this link:\n${confirmUrl}\n\nIf you didn’t ask for this, ignore this email — no reminders will be sent.\n\n${HELP_LINE_TEXT}\n\n${toolsFooterText()}\n\n${legalFooterText()}`;
  const html = `<div style="background:#f4f4f5;padding:28px 12px;font-family:system-ui,-apple-system,sans-serif">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;padding:28px 26px;color:#09090b">
      <img src="https://betterquest.iexdevs.com/email/iex-banner.gif" alt="IEXDevs" width="504" style="display:block;width:100%;height:auto;border-radius:12px;margin:0 0 20px">
      <div style="font-size:13px;font-weight:700;letter-spacing:.02em;color:#71717a">BetterQuest Notifications</div>
      <h1 style="font-size:20px;line-height:1.3;margin:10px 0 6px">Confirm your email reminders</h1>
      <p style="margin:0;color:#52525b;font-size:14px;line-height:1.55">Confirm to start receiving pending homework reminders at this address.</p>
      <p style="margin:22px 0 4px;text-align:center"><a href="${escapeHtml(confirmUrl)}" style="display:inline-block;background:#09090b;color:#ffffff;text-decoration:none;font-weight:650;font-size:15px;padding:12px 24px;border-radius:999px">Confirm reminders</a></p>
      <p style="margin:18px 0 0;padding-top:16px;border-top:1px solid #ececee;color:#52525b;font-size:13px;line-height:1.55">If you didn’t ask for this, ignore this email — no reminders will be sent.</p>
      <p style="margin:10px 0 0;color:#a1a1aa;font-size:12px;line-height:1.55">${HELP_LINE_HTML}</p>
      ${toolsFooterHtml()}
      ${legalFooterHtml()}
    </div>
  </div>`;
  return { to: '', subject: 'Confirm your BetterQuest email reminders', text, html, replyTo: DEFAULT_REPLY_TO };
}

function emailShell(heading: string, bodyHtml: string): string {
  return `<div style="background:#f4f4f5;padding:28px 12px;font-family:system-ui,-apple-system,sans-serif">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:16px;padding:28px 26px;color:#09090b">
      <img src="https://betterquest.iexdevs.com/email/iex-banner.gif" alt="IEXDevs" width="504" style="display:block;width:100%;height:auto;border-radius:12px;margin:0 0 20px">
      <div style="font-size:13px;font-weight:700;letter-spacing:.02em;color:#71717a">BetterQuest Notifications</div>
      <h1 style="font-size:20px;line-height:1.3;margin:10px 0 6px">${heading}</h1>
      ${bodyHtml}
    </div>
  </div>`;
}

/** Sent when reminders switch on (after confirm) or off (settings/unsubscribe). */
export function remindersStateEmail(kind: 'on' | 'off', mode: EmailReminderModeValue, to: string, unsubscribeUrl?: string): OutboundEmail {
  const scheduleText = mode === 'daily'
    ? 'One digest email a day with everything pending.'
    : 'One email when an assignment is due within 24 hours, including overdue work.';
  if (kind === 'on') {
    return {
      to,
      replyTo: DEFAULT_REPLY_TO,
      subject: 'Email reminders on',
      text: `BetterQuest Notifications\n\nYou’re on.\n\n${scheduleText}\nYour first reminder arrives as soon as homework is pending${mode === 'daily' ? ' at the next daily digest' : ' and due within 24 hours'}.\n\n${HELP_LINE_TEXT}\n\n${toolsFooterText()}\n\n${legalFooterText(unsubscribeUrl)}`,
      html: emailShell('You’re on.', `<p style="margin:0;color:#52525b;font-size:14px;line-height:1.55">${scheduleText}</p>
      <p style="margin:12px 0 0;color:#52525b;font-size:14px;line-height:1.55">Your first reminder arrives as soon as homework is pending${mode === 'daily' ? ' at the next daily digest' : ' and due within 24 hours'}.</p>
      <p style="margin:18px 0 0;padding-top:16px;border-top:1px solid #ececee;color:#52525b;font-size:13px;line-height:1.55">${HELP_LINE_HTML}</p>
      ${toolsFooterHtml()}
      ${legalFooterHtml(unsubscribeUrl)}`),
    };
  }
  return {
    to,
    replyTo: DEFAULT_REPLY_TO,
    subject: 'Email reminders turned off',
    text: `BetterQuest Notifications\n\nReminders off.\n\nYou turned off BetterQuest homework email reminders. We won’t email you about homework anymore.\n\nChanged your mind? Turn them back on anytime in BetterQuest settings on Quest.\n\n${HELP_LINE_TEXT}\n\n${toolsFooterText()}\n\n${legalFooterText()}`,
    html: emailShell('Reminders off.', `<p style="margin:0;color:#52525b;font-size:14px;line-height:1.55">You turned off BetterQuest homework email reminders. We won’t email you about homework anymore.</p>
      <p style="margin:12px 0 0;color:#52525b;font-size:14px;line-height:1.55">Changed your mind? Turn them back on anytime in BetterQuest settings on Quest.</p>
      <p style="margin:18px 0 0;padding-top:16px;border-top:1px solid #ececee;color:#52525b;font-size:13px;line-height:1.55">${HELP_LINE_HTML}</p>
      ${toolsFooterHtml()}
      ${legalFooterHtml()}`),
  };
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

export async function handleReminderUnsubscribe(request: Request, env: ReminderEnv, send: SendEmail = sendViaBrevo): Promise<Response> {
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
  const existing = await readSubscription(env, token);
  await deleteSubscription(env, token);
  if (existing?.email) {
    await send(env, remindersStateEmail('off', existing.mode, existing.email)).catch(() => false);
  }
  if (request.method === 'GET') {
    return new Response('<!doctype html><title>Unsubscribed | BetterQuest</title><p style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem">You are unsubscribed from BetterQuest homework reminders.</p>', {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
    });
  }
  return json({ ok: true });
}

export async function handleReminderConfirm(request: Request, env: ReminderEnv, send: SendEmail = sendViaBrevo): Promise<Response> {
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
  const origin = (env.SITE_ORIGIN?.trim() || SITE_ORIGIN_DEFAULT).replace(/\/+$/, '');
  await send(env, remindersStateEmail('on', subscription.mode, subscription.email, `${origin}/__reminders/unsubscribe?token=${encodeURIComponent(subscription.token)}`)).catch(() => false);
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
          const origin = (env.SITE_ORIGIN?.trim() || SITE_ORIGIN_DEFAULT).replace(/\/+$/, '');
          const message = buildReminderEmail(due, 'due-soon', now, `${origin}/__reminders/unsubscribe?token=${encodeURIComponent(subscription.token)}`);
          if (await send(env, { to: subscription.email, replyTo: DEFAULT_REPLY_TO, ...message })) {
            sent += 1;
            for (const item of due) subscription.notified[`${item.id}|${item.deadlineIso}`] = true;
            changed = true;
          }
        }
      } else if (now.getUTCHours() === DAILY_DIGEST_HOUR_UTC) {
        const today = now.toISOString().slice(0, 10);
        if (subscription.pending.length && subscription.lastDailyDate !== today) {
          const origin = (env.SITE_ORIGIN?.trim() || SITE_ORIGIN_DEFAULT).replace(/\/+$/, '');
          const message = buildReminderEmail(subscription.pending, 'daily', now, `${origin}/__reminders/unsubscribe?token=${encodeURIComponent(subscription.token)}`);
          if (await send(env, { to: subscription.email, replyTo: DEFAULT_REPLY_TO, ...message })) {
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
