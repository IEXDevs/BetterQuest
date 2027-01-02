import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { createPreferencesSetupModal } from '../src/features/settings/setup-modal';
import { LocalRepository } from '../src/storage/repository';
import type { Execute } from '../src/shared/client';
import type { LocalState } from '../src/shared/models';

function harness(signedInEmail: string | null = null) {
  const dom = new JSDOM(
    '<main id="main-content"><div id="target"><h1>Quest page</h1></div></main>',
    { url: 'https://quest.cns.utexas.edu/student/courses', pretendToBeVisual: true },
  );
  let raw: LocalState | undefined;
  const repo = new LocalRepository({
    read: async () => raw,
    write: async (state: LocalState) => { raw = structuredClone(state); },
  });
  const run: Execute = command => repo.execute(command);
  (dom.window as unknown as { chrome: unknown }).chrome = {
    runtime: {
      sendMessage: async (message: { type: string; email?: string }) => {
        switch (message.type) {
          case 'betterquest:easyaccess:status': return signedInEmail ? { signedIn: true, email: signedInEmail } : { signedIn: false, email: null };
          case 'betterquest:easyaccess:otp': return { ok: true };
          case 'betterquest:easyaccess:verify': return { ok: true, email: message.email };
          case 'betterquest:easyaccess:signout': return { ok: true };
          case 'betterquest:easyaccess:oauth': return { ok: true };
          case 'betterquest:easyaccess:pull': return { ok: false };
          default: return { ok: false };
        }
      },
    },
  };
  const modal = createPreferencesSetupModal(dom.window.document, run, { darkAvailable: () => false });
  const shadow = modal.element.shadowRoot!;
  const switchByLabel = (label: string) =>
    [...shadow.querySelectorAll<HTMLInputElement>('input.apple-switch')].find(input => input.getAttribute('aria-label') === label)!;
  const buttonByText = (text: string) =>
    [...shadow.querySelectorAll<HTMLButtonElement>('button')].find(b => b.textContent?.startsWith(text))!;
  const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
  return { dom, modal, shadow, switchByLabel, buttonByText, pause, state: () => raw };
}

test('setup modal opens over the page with Apple-style switches and gates the email field', async () => {
  const h = harness();
  try {
    assert.equal(h.modal.isOpen(), false);
    h.modal.open();
    assert.equal(h.modal.isOpen(), true);
    const card = h.shadow.querySelector('.card')!;
    assert.equal(card.getAttribute('role'), 'dialog');
    assert.equal(card.getAttribute('aria-modal'), 'true');
    assert.match(card.textContent!, /Set up your preferences/);
    const reminders = h.switchByLabel('Email reminders');
    const daily = h.switchByLabel('Daily digest');
    assert.ok(reminders && daily);
    const email = h.shadow.querySelector<HTMLInputElement>('.email-input')!;
    assert.equal(email.disabled, false, 'the address field is always typeable');
    assert.equal(daily.disabled, true);
    email.dispatchEvent(new h.dom.window.MouseEvent('pointerdown', { bubbles: true }));
    assert.equal(reminders.checked, true, 'clicking the email field turns reminders on');
    assert.equal(daily.disabled, false);
    assert.equal(h.shadow.querySelector('.summary'), null, 'no summary line under the panes');
  } finally { h.modal.dispose(); h.dom.window.close(); }
});

test('saving valid preferences stores the reminder choice and feature toggles, then closes', async () => {
  const h = harness();
  try {
    h.modal.open();
    await h.pause(30);
    h.switchByLabel('Email reminders').click();
    h.shadow.querySelector<HTMLInputElement>('.email-input')!.value = 'sam@example.edu';
    h.switchByLabel('Daily digest').click();
    h.switchByLabel('Animations').click();
    h.buttonByText('Save preferences').click();
    await h.pause(3500);
    assert.equal(h.state()?.preferences.emailReminders, undefined, 'first save sends the sign-in code instead of saving');
    assert.match(h.shadow.querySelector('.field-error')!.textContent!, /Code sent to sam@example\.edu/);
    [...h.shadow.querySelectorAll<HTMLInputElement>('.code-slot')].forEach((slot, i) => { slot.value = '123456'[i]; });
    h.buttonByText('Save preferences').click();
    await h.pause(7500);
    const state = h.state();
    assert.equal(state?.preferences.emailReminders?.email, 'sam@example.edu');
    assert.equal(state?.preferences.emailReminders?.mode, 'daily');
    assert.equal(state?.preferences.features?.animations, false);
    assert.equal(h.modal.isOpen(), false, 'the modal closes after saving');
  } finally { h.modal.dispose(); h.dom.window.close(); }
});

test('an invalid address shows its error beside the field and saves nothing', async () => {
  const h = harness();
  try {
    h.modal.open();
    h.switchByLabel('Email reminders').click();
    h.shadow.querySelector<HTMLInputElement>('.email-input')!.value = 'not-an-email';
    h.buttonByText('Save preferences').click();
    await h.pause(30);
    assert.match(h.shadow.querySelector('.field-error')!.textContent!, /valid email address/);
    assert.equal(h.shadow.querySelector<HTMLInputElement>('.email-input')!.getAttribute('aria-invalid'), 'true');
    assert.equal(h.state()?.preferences.emailReminders, undefined);
    assert.equal(h.modal.isOpen(), true);
  } finally { h.modal.dispose(); h.dom.window.close(); }
});

test('"Turn off email reminders" settles the choice so the prompt stops', async () => {
  const h = harness();
  try {
    h.modal.open();
    h.buttonByText('Turn off email reminders').click();
    await h.pause(300);
    assert.equal(h.state()?.preferences.emailRemindersSkipped, true);
    assert.equal(h.modal.isOpen(), false);
  } finally { h.modal.dispose(); h.dom.window.close(); }
});

test('a signed-in account shows its email and locks the address field', async () => {
  const h = harness('sam@example.edu');
  try {
    h.modal.open();
    await h.pause(50);
    const email = h.shadow.querySelector<HTMLInputElement>('.email-input')!;
    assert.equal(email.value, 'sam@example.edu');
    assert.equal(email.readOnly, true);
    assert.match(h.shadow.querySelector('.signed-in-line')!.textContent!, /sam@example\.edu/);
    assert.equal((h.shadow.querySelector('.iex-btn')!.parentElement as HTMLElement).hidden, true, 'the sign-in button hides once signed in');
  } finally { h.modal.dispose(); h.dom.window.close(); }
});

test('glass tone follows the resolved theme instead of falling back to white', async () => {
  const dark = harness();
  try {
    dark.modal.open({ theme: 'dark' });
    assert.equal(dark.modal.element.dataset.tone, 'dark');
  } finally { dark.modal.dispose(); dark.dom.window.close(); }
  const light = harness();
  try {
    light.modal.open({ theme: 'light' });
    assert.equal(light.modal.element.dataset.tone, 'light');
  } finally { light.modal.dispose(); light.dom.window.close(); }
});

test('"Remind me later" and Escape close without settling, so the next load prompts again', async () => {
  const h = harness();
  try {
    h.modal.open();
    h.buttonByText('Remind me later').click();
    await h.pause(300);
    assert.equal(h.modal.isOpen(), false);
    assert.equal(h.state()?.preferences.emailRemindersSkipped, undefined);

    h.modal.open();
    const reminders = h.switchByLabel('Email reminders');
    reminders.dispatchEvent(new h.dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    await h.pause(300);
    assert.equal(h.modal.isOpen(), false);
    assert.equal(h.state()?.preferences.emailRemindersSkipped, undefined);
  } finally { h.modal.dispose(); h.dom.window.close(); }
});
