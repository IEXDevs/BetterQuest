import { execute, type Execute } from '../../shared/client';
import {
  featurePreferences,
  type EmailReminderMode,
  type FeatureName,
  type Preferences,
} from '../../shared/models';
import { ThemePreferences, resolveTheme } from '../theme/preferences';
import { APPLE_SWITCH_CSS, PRESSABLE_CSS, createAppleSwitch } from './controls';
import { connectGoogleCalendar, disconnectGoogleCalendar, easyAccessStatus, googleCalendarStatus, pullSyncedPreferences, sendEasyAccessCode, signOutEasyAccess, startEasyAccessOAuth, verifyEasyAccessCode } from '../easyaccess/session';
import { EASYACCESS_URL } from '../../shared/site';

export interface PreferencesSetupModal {
  open(preferences?: Preferences): void;
  close(): void;
  dispose(): void;
  isOpen(): boolean;
  element: HTMLElement;
}

const VALID_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Sample the page behind the modal: first opaque background walking up from
 *  Quest's content root. Returns null when nothing opaque is found. */
function pageLooksDark(doc: Document): boolean | null {
  const view = doc.defaultView;
  if (!view) return null;
  const starts = [doc.querySelector('#main-content'), doc.body, doc.documentElement];
  for (const start of starts) {
    for (let node: HTMLElement | null = start as HTMLElement | null; node; node = node.parentElement) {
      const bg = view.getComputedStyle(node).backgroundColor;
      const match = bg.match(/^rgba?\(\s*(\d+)[,\s]+(\d+)[,\s]+(\d+)(?:[,\s/]+([\d.]+))?\s*\)$/);
      if (!match) continue;
      const alpha = match[4] === undefined ? 1 : Number(match[4]);
      if (alpha < 0.1) continue;
      const luminance = (0.2126 * Number(match[1]) + 0.7152 * Number(match[2]) + 0.0722 * Number(match[3])) / 255;
      return luminance < 0.45;
    }
  }
  return null;
}

/**
 * First-run preferences prompt, overlaid on the Quest page. Opened on every
 * load until the email-reminder choice is decided (saved an address, or chose
 * no reminders); closing it any other way leaves the prompt for the next load.
 */
export function createPreferencesSetupModal(
  document: Document,
  run: Execute = execute,
  options: { darkAvailable?: () => boolean } = {},
): PreferencesSetupModal {
  const host = document.createElement('div');
  host.dataset.betterquest = 'preferences-setup';
  host.hidden = true;
  const shadow = host.attachShadow({ mode: 'open' });
  const AbortCtor = document.defaultView?.AbortController ?? AbortController;
  const controller = new AbortCtor();
  const signal = controller.signal;

  const style = document.createElement('style');
  style.textContent = `
    :host { display: block; color-scheme: light; }
    :host([data-tone="dark"]) { color-scheme: dark; }
    :host([hidden]) { display: none !important; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    /* Tone tokens: strict monochrome glass, inverted by the page behind.
       Set from the resolved BetterQuest theme on open — never inherited
       Quest variables, which are scoped to content roots this host is not in. */
    :host {
      --ink: #09090b;
      --muted: #71717a;
      --glass: rgba(255, 255, 255, 0.74);
      --glass-solid: #ffffff;
      --on-primary: #ffffff;
      --fill: rgba(0, 0, 0, 0.045);
      --line: rgba(0, 0, 0, 0.09);
      --field: rgba(0, 0, 0, 0.04);
      --top-hi: rgba(255, 255, 255, 0.55);
      --bq-switch-off: #e4e4e7;
      --ring: #6366f1;
    }
    :host([data-tone="dark"]) {
      --ink: #fafafa;
      --muted: rgba(255, 255, 255, 0.62);
      --glass: rgba(16, 18, 22, 0.68);
      --glass-solid: #101216;
      --on-primary: #101216;
      --fill: rgba(255, 255, 255, 0.08);
      --line: rgba(255, 255, 255, 0.13);
      --field: rgba(255, 255, 255, 0.07);
      --top-hi: rgba(255, 255, 255, 0.14);
      --bq-switch-off: rgba(255, 255, 255, 0.24);
    }
    .backdrop {
      position: fixed;
      inset: 0;
      z-index: 2147483000;
      display: grid;
      place-items: center;
      padding: 20px;
      background: rgba(9, 9, 11, 0.42);
      backdrop-filter: blur(10px) saturate(1.5);
      -webkit-backdrop-filter: blur(10px) saturate(1.5);
      animation: bq-setup-backdrop-in 0.22s ease-out;
    }
    :host([data-tone="dark"]) .backdrop { background: rgba(0, 0, 0, 0.52); }
    .card {
      position: relative;
      width: min(560px, calc(100vw - 40px));
      max-height: calc(100dvh - 40px);
      overflow-y: auto;
      border-radius: 28px;
      padding: 28px 26px 22px;
      background: var(--glass);
      backdrop-filter: blur(20px) saturate(165%);
      -webkit-backdrop-filter: blur(20px) saturate(165%);
      color: var(--ink);
      border: 1px solid var(--line);
      box-shadow:
        inset 0 1px 0 var(--top-hi),
        inset 0 0 0 1px rgba(255, 255, 255, 0.03),
        0 24px 70px -12px rgba(0, 0, 0, 0.45),
        0 4px 18px rgba(0, 0, 0, 0.18);
      font: 17px/1.5 ui-rounded, 'Avenir Next', -apple-system, sans-serif;
      animation: bq-setup-card-in 0.34s cubic-bezier(.2, .8, .2, 1);
    }
    @supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
      .card, .backdrop { backdrop-filter: none; -webkit-backdrop-filter: none; }
      .card { background: var(--glass-solid); }
    }
    @media (prefers-reduced-transparency: reduce) {
      .card, .backdrop { backdrop-filter: none; -webkit-backdrop-filter: none; }
      .card { background: var(--glass-solid); }
    }
    @media (forced-colors: active) {
      .card { background: Canvas; color: CanvasText; border: 1px solid CanvasText; }
    }
    .card-head { display: flex; align-items: flex-start; gap: 12px; }
    h2 { margin: 2px 0 4px; font-size: 24px; font-weight: 800; letter-spacing: -0.02em; text-wrap: balance; }
    .lede { margin: 0; color: var(--muted); font-size: 16px; text-wrap: pretty; }
    .close {
      margin-left: auto; flex: none;
      width: 46px; height: 46px;
      display: grid; place-items: center;
      border: 0; border-radius: 999px;
      background: var(--fill);
      color: var(--muted);
      font-size: 17px; line-height: 1;
    }
    .panes {
      display: grid;
      gap: 14px;
      margin-top: 16px;
    }
    @media (width >= 42rem) {
      /* Laptops: fields left, options right. Measured from the parts —
         email field + account block need ~340px, options ~300px. */
      .card { width: min(960px, calc(100vw - 56px)); }
      .panes { grid-template-columns: minmax(0, 1.08fr) minmax(0, 1fr); align-items: start; }
    }
    .rows {
      background: var(--fill);
      border-radius: 22px;
      padding: 2px 20px;
    }
    .row {
      display: flex; align-items: center; justify-content: space-between; gap: 20px;
      padding: 15px 0;
      border-bottom: 1px solid var(--line);
      animation: bq-setup-row-in 0.3s cubic-bezier(.2, .8, .2, 1) backwards;
    }
    .row:last-child, .email-field:last-child, .account-box:last-of-type { border-bottom: 0; }
    .row-text { min-width: 0; }
    .row-title { display: block; font-weight: 700; font-size: 17px; }
    .row-desc { display: block; margin-top: 2px; color: var(--muted); font-size: 15px; text-wrap: pretty; }
    .email-field { padding: 12px 0 15px; border-bottom: 1px solid var(--line); transition: opacity 0.2s ease; }
    .email-field.is-off { opacity: 0.45; }
    .email-input {
      width: 100%;
      padding: 14px 15px;
      border-radius: 14px;
      border: 1px solid var(--line);
      background: var(--field);
      color: var(--ink);
      font: inherit;
    }
    .email-input::placeholder { color: var(--muted); }
    .email-input:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .email-input[aria-invalid="true"] { border-color: #dc2626; }
    .field-error { min-height: 22px; margin: 8px 2px 0; color: #dc2626; font-size: 14px; }
    .field-error:empty { min-height: 0; margin-top: 0; }
    .account-box { padding: 15px 0; border-bottom: 1px solid var(--line); }
    .iex-btn {
      width: 100%; min-height: 54px;
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      padding: 14px 20px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--field);
      color: var(--ink);
      font: inherit; font-weight: 750;
    }
    .btn-success { background: #16a34a !important; color: #fff !important; border-color: transparent !important; }
    .btn-error { background: #dc2626 !important; color: #fff !important; border-color: transparent !important; }
    .code-slots { display: flex; gap: 8px; flex: 1; min-width: 0; }
    .code-slot {
      flex: 1; min-width: 0; height: 54px;
      padding: 0; text-align: center;
      border-radius: 14px;
      border: 1px solid var(--line);
      background: var(--field);
      color: var(--ink);
      font: inherit; font-size: 22px; font-weight: 700;
      font-variant-numeric: tabular-nums slashed-zero;
    }
    .code-slot:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
    .send-code-btn {
      width: 100%; min-height: 52px;
      padding: 12px 18px;
      border-radius: 999px;
      border: 1px solid var(--line);
      background: var(--field);
      color: var(--ink);
      font: inherit; font-weight: 750;
    }
    .signed-in-line { display: flex; align-items: center; gap: 10px; }
    .signed-in-line .who { min-width: 0; flex: 1; }
    .signed-in-line .who b { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .signed-in-line .who span { color: var(--muted); font-size: 12px; }
    .code-row { display: flex; align-items: stretch; gap: 10px; margin-top: 10px; }
    @media (pointer: coarse) {
      .email-input { font-size: 16px; }
    }
    .small-quiet {
      min-height: 48px; padding: 10px 17px;
      border: 0; border-radius: 999px;
      background: var(--fill);
      color: var(--ink);
      font: inherit; font-weight: 650;
    }
    .send-code-row { margin-top: 8px; }
    .calendar-box { padding: 15px 0 4px; }
    .calendar-btn { margin-top: 10px; }
    .or-line { display: block; margin-top: 10px; text-align: center; color: var(--muted); font-size: 13px; text-decoration: underline; text-underline-offset: 2px; }
    .actions { display: flex; flex-direction: column; gap: 12px; margin-top: 22px; }
    .primary {
      width: 100%;
      display: inline-flex; align-items: center; justify-content: center; gap: 9px;
      min-height: 56px;
      padding: 15px 22px;
      border: 0; border-radius: 999px;
      background: var(--ink); color: var(--on-primary);
      font: inherit; font-weight: 750;
    }
    .primary .btn-icon { display: none; width: 17px; height: 17px; flex: none; }
    .primary.is-busy .btn-icon.is-spinner {
      display: block;
      border-radius: 50%;
      border: 2px solid currentColor;
      border-top-color: transparent;
      animation: bq-setup-spin 0.7s linear infinite;
    }
    .primary.is-success .btn-icon.is-check { display: block; }
    .primary.is-busy .btn-label, .primary.is-success .btn-label { opacity: 0.55; }
    .quiet-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .quiet {
      min-height: 52px;
      padding: 12px 8px;
      border: 0; border-radius: 999px;
      background: transparent;
      color: var(--muted);
      font: inherit; font-weight: 600;
    }
    .save-error { margin: 2px 2px 0; color: #dc2626; font-size: 15px; }
    .save-error:empty { display: none; }
    @keyframes bq-setup-backdrop-in { from { opacity: 0; } }
    @keyframes bq-setup-card-in { from { opacity: 0; transform: scale(0.96) translateY(8px); } }
    @keyframes bq-setup-row-in { from { opacity: 0; transform: translateY(6px); } }
    @keyframes bq-setup-spin { to { transform: rotate(360deg); } }
    @keyframes bq-setup-shake {
      0%, 100% { transform: translateX(0); }
      20% { transform: translateX(-6px); }
      40% { transform: translateX(5px); }
      60% { transform: translateX(-3px); }
      80% { transform: translateX(1px); }
    }
    .is-shaking { animation: bq-setup-shake 0.4s ease-out; }
    .host-closing .backdrop { animation: bq-setup-backdrop-out 0.16s ease-in forwards; }
    .host-closing .card { animation: bq-setup-card-out 0.16s cubic-bezier(.4, 0, .2, 1) forwards; }
    @keyframes bq-setup-backdrop-out { to { opacity: 0; } }
    @keyframes bq-setup-card-out { to { opacity: 0; transform: scale(0.98) translateY(4px); } }
    @media (prefers-reduced-motion: reduce) {
      .backdrop, .card, .row, .is-shaking { animation: none; }
      .host-closing .backdrop, .host-closing .card { animation: bq-setup-backdrop-out 0.1s linear forwards; }
    }
    ${APPLE_SWITCH_CSS}
    ${PRESSABLE_CSS}
    /* 125% pane scale: larger switches than the shared menu default. */
    .apple-switch { width: 64px; height: 40px; }
    .apple-switch::after { width: 34px; height: 34px; top: 3px; left: 3px; }
    .apple-switch:checked::after { transform: translateX(24px); }
  `;

  const backdrop = document.createElement('div');
  backdrop.className = 'backdrop';
  const card = document.createElement('section');
  card.className = 'card';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-modal', 'true');
  card.setAttribute('aria-labelledby', 'bq-setup-title');
  backdrop.append(card);
  shadow.append(style, backdrop);

  const head = document.createElement('div');
  head.className = 'card-head';
  const headingWrap = document.createElement('div');
  const title = document.createElement('h2');
  title.id = 'bq-setup-title';
  title.textContent = 'Set up your preferences';
  const lede = document.createElement('p');
  lede.className = 'lede';
  lede.textContent = 'You can change these anytime in BetterQuest settings.';
  headingWrap.append(title, lede);
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'close pressable';
  closeButton.setAttribute('aria-label', 'Close setup');
  closeButton.textContent = '×';
  head.append(headingWrap, closeButton);
  card.append(head);

  const panes = document.createElement('div');
  panes.className = 'panes';
  const rows = document.createElement('div');
  rows.className = 'rows';
  const prefsRows = document.createElement('div');
  prefsRows.className = 'rows';
  panes.append(rows, prefsRows);
  card.append(panes);

  interface ToggleRow { input: HTMLInputElement }
  const toggleRows: ToggleRow[] = [];
  function toggleRow(rowTitle: string, description: string, parent: HTMLElement = rows): HTMLInputElement {
    const row = document.createElement('div');
    row.className = 'row';
    row.style.animationDelay = `${toggleRows.length * 30}ms`;
    const text = document.createElement('span');
    text.className = 'row-text';
    const name = document.createElement('span');
    name.className = 'row-title';
    name.textContent = rowTitle;
    const desc = document.createElement('span');
    desc.className = 'row-desc';
    desc.textContent = description;
    text.append(name, desc);
    const input = createAppleSwitch(document, rowTitle);
    row.append(text, input);
    parent.append(row);
    toggleRows.push({ input });
    return input;
  }

  const remindersSwitch = toggleRow('Email reminders', 'Pending homework, sent to your inbox.');

  const accountBox = document.createElement('div');
  accountBox.className = 'account-box';
  const signedOutWrap = document.createElement('div');
  const iexButton = document.createElement('button');
  iexButton.type = 'button';
  iexButton.className = 'iex-btn pressable';
  iexButton.textContent = 'Sign in with Google';
  const easyAccessLink = document.createElement('a');
  easyAccessLink.href = EASYACCESS_URL;
  easyAccessLink.target = '_blank';
  easyAccessLink.rel = 'noopener noreferrer';
  easyAccessLink.className = 'or-line';
  easyAccessLink.textContent = 'What is EasyAccess?';
  signedOutWrap.append(iexButton, easyAccessLink);
  const signedInWrap = document.createElement('div');
  signedInWrap.className = 'signed-in-line';
  signedInWrap.hidden = true;
  const whoWrap = document.createElement('span');
  whoWrap.className = 'who';
  const whoLabel = document.createElement('span');
  whoLabel.textContent = 'Signed in with IEX';
  const whoEmail = document.createElement('b');
  const signOutButton = document.createElement('button');
  signOutButton.type = 'button';
  signOutButton.className = 'small-quiet pressable';
  signOutButton.textContent = 'Sign out';
  whoWrap.append(whoLabel, whoEmail);
  signedInWrap.append(whoWrap, signOutButton);
  accountBox.append(signedOutWrap, signedInWrap);
  rows.append(accountBox);

  const emailField = document.createElement('div');
  emailField.className = 'email-field';
  const emailInput = document.createElement('input');
  emailInput.type = 'email';
  emailInput.className = 'email-input';
  emailInput.placeholder = 'you@example.com';
  emailInput.setAttribute('aria-label', 'Email address for homework reminders');
  emailInput.autocomplete = 'email';
  emailInput.setAttribute('aria-describedby', 'bq-setup-email-error');
  const codeRow = document.createElement('div');
  codeRow.className = 'code-row';
  codeRow.hidden = true;
  const codeSlots = document.createElement('div');
  codeSlots.className = 'code-slots';
  codeSlots.setAttribute('role', 'group');
  codeSlots.setAttribute('aria-label', 'Verification code from your email');
  const slotInputs: HTMLInputElement[] = [];
  for (let i = 0; i < 6; i += 1) {
    const slot = document.createElement('input');
    slot.type = 'text';
    slot.className = 'code-slot';
    slot.maxLength = 1;
    slot.inputMode = 'numeric';
    slot.autocomplete = i === 0 ? 'one-time-code' : 'off';
    slot.setAttribute('aria-label', `Code digit ${i + 1}`);
    slotInputs.push(slot);
    codeSlots.append(slot);
  }
  const verifyButton = document.createElement('button');
  verifyButton.type = 'button';
  verifyButton.className = 'small-quiet pressable';
  verifyButton.textContent = 'Verify code';
  codeRow.append(codeSlots, verifyButton);
  const sendCodeRow = document.createElement('div');
  sendCodeRow.className = 'send-code-row';
  const sendCodeButton = document.createElement('button');
  sendCodeButton.type = 'button';
  sendCodeButton.className = 'send-code-btn pressable';
  sendCodeButton.textContent = 'Send code';
  sendCodeRow.append(sendCodeButton);
  const emailError = document.createElement('p');
  emailError.className = 'field-error';
  emailError.id = 'bq-setup-email-error';
  emailError.setAttribute('role', 'alert');
  emailField.append(emailInput, codeRow, sendCodeRow, emailError);
  rows.append(emailField);

  const dailySwitch = toggleRow('Daily digest', 'All pending homework, once a day.', prefsRows);
  const trackerSwitch = toggleRow('Assignment tracker', 'Homepage overview and course summaries.', prefsRows);
  const bookmarksSwitch = toggleRow('Question bookmarks', 'Save questions from any homework page.', prefsRows);
  const animationsSwitch = toggleRow('Animations', 'Celebrations and motion.', prefsRows);
  const darkSwitch = toggleRow('Dark mode', 'Darken Quest pages. PDFs keep their colors.', prefsRows);

  const calendarBox = document.createElement('div');
  calendarBox.className = 'calendar-box';
  const calendarTitle = document.createElement('span');
  calendarTitle.className = 'row-title';
  calendarTitle.textContent = 'Google Calendar';
  const calendarStatus = document.createElement('span');
  calendarStatus.className = 'row-desc';
  calendarStatus.textContent = 'Homework on a separate BetterQuest calendar.';
  const calendarButton = document.createElement('button');
  calendarButton.type = 'button';
  calendarButton.className = 'iex-btn pressable calendar-btn';
  calendarButton.textContent = 'Connect Google Calendar';
  calendarBox.append(calendarTitle, calendarStatus, calendarButton);
  prefsRows.append(calendarBox);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const saveButton = document.createElement('button');
  saveButton.type = 'button';
  saveButton.className = 'primary pressable';
  const saveLabel = document.createElement('span');
  saveLabel.className = 'btn-label';
  saveLabel.textContent = 'Save preferences';
  const spinner = document.createElement('span');
  spinner.className = 'btn-icon is-spinner';
  spinner.setAttribute('aria-hidden', 'true');
  const check = document.createElement('span');
  check.className = 'btn-icon is-check';
  check.setAttribute('aria-hidden', 'true');
  check.textContent = '✓';
  saveButton.append(saveLabel, spinner, check);

  const noButton = document.createElement('button');
  noButton.type = 'button';
  noButton.className = 'quiet pressable';
  noButton.textContent = 'Turn off email reminders';
  const laterButton = document.createElement('button');
  laterButton.type = 'button';
  laterButton.className = 'quiet pressable';
  laterButton.textContent = 'Remind me later';
  const saveError = document.createElement('p');
  saveError.className = 'save-error';
  saveError.setAttribute('role', 'alert');
  const quietRow = document.createElement('div');
  quietRow.className = 'quiet-row';
  quietRow.append(noButton, laterButton);
  actions.append(saveButton, quietRow, saveError);
  card.append(actions);

  let disposed = false;
  let busy = false;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;
  let returnFocusTo: Element | null = null;
  let inerted: HTMLElement[] = [];
  let initialFeatures = featurePreferences(undefined);
  let initialDark = false;
  let accountEmail: string | null = null;
  let codeSent = false;
  let accountBusy = false;
  const flashTimers = new Set<ReturnType<typeof setTimeout>>();

  function codeValue(): string {
    return slotInputs.map(slot => slot.value).join('');
  }

  function clearCodeSlots(): void {
    for (const slot of slotInputs) slot.value = '';
  }

  function focusSlot(index = 0): void {
    const slot = slotInputs[Math.min(index, slotInputs.length - 1)];
    try { slot.focus({ preventScroll: true }); } catch { slot.focus(); }
    slot.select();
  }

  /** Green check for 3 seconds on success; red shake for 3 seconds on failure,
   *  then back to the resting label so the action can be retried. */
  function flashButton(button: HTMLButtonElement, ok: boolean, label?: string): Promise<void> {
    const original = button.textContent;
    button.classList.add(ok ? 'btn-success' : 'btn-error');
    if (!ok) button.classList.add('is-shaking');
    if (label) button.textContent = label;
    return new Promise<void>(resolve => {
      const timer = setTimeout(() => {
        flashTimers.delete(timer);
        button.classList.remove('btn-success', 'btn-error', 'is-shaking');
        if (label) button.textContent = original;
        resolve();
      }, 3000);
      flashTimers.add(timer);
    });
  }

  function paintSummary(): void {
    emailField.classList.toggle('is-off', !remindersSwitch.checked);
    // Never disable the email field: clicking it is how most people turn
    // reminders on, and a disabled field silently eats that click.
    dailySwitch.disabled = !remindersSwitch.checked;
  }

  function paintAccount(): void {
    signedOutWrap.hidden = Boolean(accountEmail);
    signedInWrap.hidden = !accountEmail;
    if (accountEmail) {
      whoEmail.textContent = accountEmail;
      emailInput.value = accountEmail;
    }
    emailInput.readOnly = Boolean(accountEmail);
    sendCodeRow.hidden = Boolean(accountEmail);
    codeRow.hidden = Boolean(accountEmail) || !codeSent;
  }

  let calendarConnected = false;
  let calendarBusy = false;

  function paintCalendar(): void {
    calendarButton.textContent = calendarConnected ? 'Disconnect Google Calendar' : 'Connect Google Calendar';
    calendarStatus.textContent = calendarConnected
      ? 'Connected — homework syncs to your BetterQuest calendar.'
      : accountEmail
        ? 'Not connected yet. Connect here, or find this link again anytime in the BetterQuest menu under Google Calendar.'
        : 'Sign in with Google to auto-connect your calendar. You can also find this link again anytime in the BetterQuest menu under Google Calendar.';
  }

  async function loadCalendarStatus(): Promise<void> {
    const status = await googleCalendarStatus(document).catch(() => ({ connected: false, calendarId: null }));
    if (disposed || host.hidden) return;
    calendarConnected = status.connected;
    paintCalendar();
  }

  async function toggleCalendar(): Promise<void> {
    if (calendarBusy) return;
    calendarBusy = true;
    try {
      if (calendarConnected) {
        await disconnectGoogleCalendar(document).catch(() => false);
        calendarConnected = false;
        paintCalendar();
        return;
      }
      const started = await connectGoogleCalendar(document);
      if (!started.ok) {
        calendarStatus.textContent = started.error || 'Could not start Google sign-in. Try again.';
        await flashButton(calendarButton, false);
        return;
      }
      for (let attempt = 0; attempt < 36 && !disposed && !host.hidden; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        const status = await googleCalendarStatus(document).catch(() => ({ connected: false, calendarId: null }));
        if (status.connected) {
          calendarConnected = true;
          paintCalendar();
          await flashButton(calendarButton, true, 'Connected ✓');
          paintCalendar();
          return;
        }
      }
      if (!disposed && !host.hidden) {
        calendarStatus.textContent = 'Google sign-in did not finish. Try again.';
        await flashButton(calendarButton, false);
      }
    } finally {
      calendarBusy = false;
    }
  }

  async function loadAccount(): Promise<void> {
    const status = await easyAccessStatus(document).catch(() => ({ signedIn: false, email: null }));
    if (disposed || host.hidden) return;
    accountEmail = status.signedIn ? status.email : null;
    paintAccount();
    paintSummary();
    paintCalendar();
  }

  async function requestCode(): Promise<boolean> {
    if (accountBusy) return false;
    const email = emailInput.value.trim();
    if (!VALID_EMAIL.test(email)) {
      emailInput.setAttribute('aria-invalid', 'true');
      emailError.textContent = 'Enter a valid email address, like you@example.com.';
      shakeField();
      emailInput.focus();
      void flashButton(sendCodeButton, false);
      return false;
    }
    accountBusy = true;
    sendCodeButton.setAttribute('aria-busy', 'true');
    try {
      const result = await sendEasyAccessCode(email, document);
      if (!result.ok) {
        emailError.textContent = result.error || 'Could not send the code. Try again.';
        await flashButton(sendCodeButton, false);
        return false;
      }
      codeSent = true;
      emailError.textContent = '';
      paintAccount();
      focusSlot();
      await flashButton(sendCodeButton, true, 'Code sent ✓');
      sendCodeButton.textContent = 'Resend code';
      return true;
    } finally {
      accountBusy = false;
      sendCodeButton.removeAttribute('aria-busy');
    }
  }

  async function verifyCode(): Promise<boolean> {
    if (accountBusy || accountEmail) return Boolean(accountEmail);
    const email = emailInput.value.trim();
    const code = codeValue();
    if (!/^\d{4,10}$/.test(code)) {
      emailError.textContent = 'Enter the code from your email.';
      focusSlot();
      await flashButton(verifyButton, false);
      return false;
    }
    accountBusy = true;
    try {
      const result = await verifyEasyAccessCode(email, code, document);
      if (!result.ok || !result.email) {
        emailError.textContent = result.error || 'Couldn’t verify the code. Try again.';
        clearCodeSlots();
        focusSlot();
        await flashButton(verifyButton, false);
        return false;
      }
      await flashButton(verifyButton, true, 'Verified ✓');
      accountEmail = result.email;
      codeSent = false;
      clearCodeSlots();
      paintAccount();
      // Pull this account's synced preferences, then repaint the toggles so
      // Save continues from what the account already chose elsewhere. When
      // the account has nothing saved yet, keep the choices made here.
      const pulled = await pullSyncedPreferences(document).catch(() => false);
      if (pulled) {
        try {
          const state = await run({ kind: 'state:read' });
          if (!disposed && !host.hidden) applyPreferences(state.preferences);
        } catch { /* keep the current toggle values */ }
      }
      return true;
    } finally {
      accountBusy = false;
    }
  }

  function setInert(on: boolean): void {
    const parent = host.parentElement;
    if (!parent) return;
    if (on) {
      inerted = [...parent.children].filter(el => el !== host) as HTMLElement[];
      for (const el of inerted) { try { el.inert = true; } catch { /* older browsers simply skip inert */ } }
    } else {
      for (const el of inerted) { try { el.inert = false; } catch { /* ignore */ } }
      inerted = [];
    }
  }

  function focusFirst(): void {
    const target = remindersSwitch.checked ? emailInput : remindersSwitch;
    try { target.focus({ preventScroll: true }); } catch { target.focus(); }
  }

  function applyPreferences(preferences?: Preferences): void {
    initialFeatures = featurePreferences(preferences);
    trackerSwitch.checked = initialFeatures.assignments;
    bookmarksSwitch.checked = initialFeatures.bookmarks;
    animationsSwitch.checked = initialFeatures.animations;
    const darkAvailable = options.darkAvailable?.() ?? false;
    darkSwitch.disabled = !darkAvailable;
    darkSwitch.closest('.row')?.toggleAttribute('hidden', !darkAvailable);
    const media = document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
    initialDark = resolveTheme(preferences?.theme ?? 'system', Boolean(media?.matches)) === 'dark';
    darkSwitch.checked = initialDark;
    // Glass tone follows the page actually behind the modal. With known
    // preferences the resolved theme wins; otherwise sample Quest itself.
    const toneDark = preferences ? initialDark : (pageLooksDark(document) ?? initialDark);
    host.dataset.tone = toneDark ? 'dark' : 'light';

    const reminders = preferences?.emailReminders;
    remindersSwitch.checked = Boolean(reminders);
    dailySwitch.checked = reminders?.mode === 'daily';
    if (!accountEmail) emailInput.value = reminders?.email || '';
    paintSummary();
    paintAccount();
  }

  function open(preferences?: Preferences): void {
    if (disposed || !host.hidden) return;
    if (closeTimer) { clearTimeout(closeTimer); closeTimer = undefined; }
    host.classList.remove('host-closing');
    codeSent = false;
    clearCodeSlots();
    sendCodeButton.textContent = 'Send code';
    applyPreferences(preferences);
    emailInput.removeAttribute('aria-invalid');
    emailError.textContent = '';
    saveError.textContent = '';
    saveButton.classList.remove('is-busy', 'is-success');
    saveButton.setAttribute('aria-busy', 'false');

    returnFocusTo = document.activeElement;
    host.hidden = false;
    setInert(true);
    focusFirst();
    void loadAccount();
    void loadCalendarStatus();
  }

  function close(): void {
    if (host.hidden) return;
    host.classList.add('host-closing');
    setInert(false);
    const restore = returnFocusTo;
    returnFocusTo = null;
    if (restore && restore.isConnected && typeof (restore as HTMLElement).focus === 'function') {
      try { (restore as HTMLElement).focus({ preventScroll: true }); } catch { /* page keeps its place */ }
    }
    closeTimer = setTimeout(() => {
      closeTimer = undefined;
      host.hidden = true;
      host.classList.remove('host-closing');
    }, 165);
  }

  function shakeField(): void {
    emailInput.classList.remove('is-shaking');
    void emailInput.offsetWidth;
    emailInput.classList.add('is-shaking');
  }

  async function persist(): Promise<void> {
    if (busy) return;
    emailError.textContent = '';
    saveError.textContent = '';
    if (remindersSwitch.checked) {
      const email = (accountEmail ?? emailInput.value).trim();
      if (!VALID_EMAIL.test(email)) {
        emailInput.setAttribute('aria-invalid', 'true');
        emailError.textContent = 'Enter a valid email address, like you@example.com.';
        shakeField();
        emailInput.focus();
        void flashButton(saveButton, false);
        return;
      }
      if (!accountEmail) {
        if (!codeSent) {
          if (await requestCode()) {
            emailError.textContent = `Code sent to ${email}. Enter it above, then choose Save preferences.`;
            focusSlot();
          }
          return;
        }
        if (!(await verifyCode())) return;
      }
    }
    busy = true;
    saveButton.classList.add('is-busy');
    saveButton.setAttribute('aria-busy', 'true');
    try {
      if (remindersSwitch.checked) {
        const mode: EmailReminderMode = dailySwitch.checked ? 'daily' : 'due-soon';
        await run({ kind: 'email-reminders:set', email: (accountEmail ?? emailInput.value).trim(), mode });
      } else {
        await run({ kind: 'email-reminders:skip' });
      }
      const featureChanges: [FeatureName, boolean, boolean][] = [
        ['assignments', trackerSwitch.checked, initialFeatures.assignments],
        ['bookmarks', bookmarksSwitch.checked, initialFeatures.bookmarks],
        ['animations', animationsSwitch.checked, initialFeatures.animations],
      ];
      for (const [feature, enabled, was] of featureChanges) {
        if (enabled !== was) await run({ kind: 'feature:set', feature, enabled });
      }
      if (!darkSwitch.disabled && darkSwitch.checked !== initialDark) {
        await new ThemePreferences(run).set(darkSwitch.checked ? 'dark' : 'light');
      }
      saveButton.classList.remove('is-busy');
      saveButton.classList.add('btn-success');
      saveLabel.textContent = 'Preferences saved ✓';
      document.defaultView?.dispatchEvent(new document.defaultView.Event('betterquest:preferences-changed'));
      await new Promise(resolve => setTimeout(resolve, 3000));
      saveLabel.textContent = 'Save preferences';
      saveButton.classList.remove('btn-success');
      if (!disposed) close();
    } catch {
      saveButton.classList.remove('is-busy');
      saveButton.setAttribute('aria-busy', 'false');
      saveError.textContent = 'Couldn’t save your preferences. Check your connection and try again.';
      await flashButton(saveButton, false);
    } finally {
      busy = false;
    }
  }

  remindersSwitch.addEventListener('change', paintSummary, { signal });
  dailySwitch.addEventListener('change', paintSummary, { signal });
  const ensureRemindersOn = () => {
    if (!remindersSwitch.checked) {
      remindersSwitch.checked = true;
      if (!accountEmail) emailInput.readOnly = false;
      paintSummary();
    }
  };
  emailInput.addEventListener('pointerdown', ensureRemindersOn, { signal });
  emailInput.addEventListener('focus', ensureRemindersOn, { signal });
  emailInput.addEventListener('input', () => {
    if (emailInput.getAttribute('aria-invalid') === 'true' && VALID_EMAIL.test(emailInput.value.trim())) {
      emailInput.removeAttribute('aria-invalid');
      emailError.textContent = '';
    }
  }, { signal });
  iexButton.addEventListener('click', async () => {
    if (accountBusy || accountEmail) return;
    accountBusy = true;
    try {
      const started = await startEasyAccessOAuth('google', document);
      if (!started.ok) {
        emailError.textContent = started.error || 'Could not start Google sign-in. Try again.';
        await flashButton(iexButton, false);
        return;
      }
      for (let attempt = 0; attempt < 36 && !disposed && !host.hidden; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        const status = await easyAccessStatus(document).catch(() => ({ signedIn: false, email: null }));
        if (status.signedIn && status.email) {
          accountEmail = status.email;
          paintAccount();
          paintSummary();
          paintCalendar();
          await flashButton(iexButton, true, 'Signed in ✓');
          return;
        }
      }
      if (!disposed && !host.hidden) {
        emailError.textContent = 'Google sign-in did not finish. Or use the email code below.';
      }
    } finally { accountBusy = false; }
  }, { signal });
  signOutButton.addEventListener('click', async () => {
    if (accountBusy) return;
    accountBusy = true;
    try {
      await signOutEasyAccess(document);
      accountEmail = null;
      codeSent = false;
      clearCodeSlots();
      emailInput.readOnly = false;
      paintAccount();
      paintSummary();
    } finally { accountBusy = false; }
  }, { signal });
  calendarButton.addEventListener('click', () => { void toggleCalendar(); }, { signal });
  sendCodeButton.addEventListener('click', () => { void requestCode(); }, { signal });
  verifyButton.addEventListener('click', () => { void verifyCode(); }, { signal });
  slotInputs.forEach((slot, index) => {
    slot.addEventListener('input', () => {
      const digits = slot.value.replace(/\D/g, '');
      if (digits.length > 1) {
        slotInputs.forEach((other, i) => { if (i >= index) other.value = digits[i - index] || ''; });
        focusSlot(Math.min(index + digits.length, slotInputs.length - 1));
        return;
      }
      slot.value = digits;
      if (digits && index < slotInputs.length - 1) focusSlot(index + 1);
    }, { signal });
    slot.addEventListener('paste', event => {
      event.preventDefault();
      const digits = (event as ClipboardEvent).clipboardData?.getData('text')?.replace(/\D/g, '') || '';
      slotInputs.forEach((other, i) => { if (i >= index) other.value = digits[i - index] || ''; });
      focusSlot(Math.min(index + digits.length, slotInputs.length - 1));
    }, { signal });
    slot.addEventListener('keydown', event => {
      const key = (event as KeyboardEvent).key;
      if (key === 'Enter') { event.preventDefault(); void verifyCode(); }
      else if (key === 'Backspace' && !slot.value && index > 0) focusSlot(index - 1);
    }, { signal });
  });
  saveButton.addEventListener('click', () => { void persist(); }, { signal });
  noButton.addEventListener('click', async () => {
    if (busy) return;
    remindersSwitch.checked = false;
    paintSummary();
    busy = true;
    try { await run({ kind: 'email-reminders:skip' }); } catch { /* next load prompts again */ }
    busy = false;
    document.defaultView?.dispatchEvent(new document.defaultView.Event('betterquest:preferences-changed'));
    close();
  }, { signal });
  laterButton.addEventListener('click', close, { signal });
  closeButton.addEventListener('click', close, { signal });
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close(); }, { signal });
  shadow.addEventListener('keydown', event => {
    if ((event as KeyboardEvent).key === 'Escape') close();
  }, { signal });
  shadow.addEventListener('click', event => event.stopPropagation(), { signal });

  const mountParent = document.body || document.documentElement;
  mountParent.append(host);

  return {
    open,
    close,
    isOpen: () => !host.hidden,
    element: host,
    dispose() {
      if (disposed) return;
      disposed = true;
      controller.abort();
      for (const timer of flashTimers) clearTimeout(timer);
      flashTimers.clear();
      if (closeTimer) clearTimeout(closeTimer);
      setInert(false);
      host.remove();
    },
  };
}
