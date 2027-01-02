/**
 * Content-script side of EasyAccess sign-in. All token handling happens in
 * the background worker; pages only ever learn signed-in-or-not and the
 * account email, never session tokens.
 */
export interface EasyAccessStatus {
  signedIn: boolean;
  email: string | null;
}

export interface EasyAccessResult {
  ok: boolean;
  email?: string;
  error?: string;
}

type ChromeLike = {
  runtime?: {
    sendMessage?: (message: unknown) => Promise<unknown>;
  };
};

function chromeRuntime(doc?: Document): ChromeLike['runtime'] {
  const view = doc?.defaultView as (Window & { chrome?: ChromeLike }) | null;
  const fromView = view?.chrome?.runtime;
  if (fromView?.sendMessage) return fromView;
  const globalChrome = (globalThis as { chrome?: ChromeLike }).chrome;
  return globalChrome?.runtime?.sendMessage ? globalChrome.runtime : undefined;
}

async function ask<T>(doc: Document | undefined, message: unknown): Promise<T | null> {
  const runtime = chromeRuntime(doc);
  if (!runtime?.sendMessage) return null;
  try {
    return await runtime.sendMessage(message) as T | null;
  } catch {
    return null;
  }
}

export async function easyAccessStatus(doc?: Document): Promise<EasyAccessStatus> {
  const status = await ask<EasyAccessStatus>(doc, { type: 'betterquest:easyaccess:status' });
  return status?.signedIn && status.email ? { signedIn: true, email: status.email } : { signedIn: false, email: null };
}

export async function sendEasyAccessCode(email: string, doc?: Document): Promise<EasyAccessResult> {
  const result = await ask<EasyAccessResult>(doc, { type: 'betterquest:easyaccess:otp', email });
  return result?.ok ? { ok: true } : { ok: false, error: result?.error };
}

export async function verifyEasyAccessCode(email: string, code: string, doc?: Document): Promise<EasyAccessResult> {
  const result = await ask<EasyAccessResult>(doc, { type: 'betterquest:easyaccess:verify', email, code });
  return result?.ok && result.email ? { ok: true, email: result.email } : { ok: false, error: result?.error };
}

/** Starts a provider OAuth flow in a new tab (background opens it). */
export async function startEasyAccessOAuth(provider: string, doc?: Document): Promise<EasyAccessResult> {
  const result = await ask<EasyAccessResult>(doc, { type: 'betterquest:easyaccess:oauth', provider });
  return result?.ok ? { ok: true } : { ok: false, error: result?.error };
}

export async function signOutEasyAccess(doc?: Document): Promise<boolean> {
  const result = await ask<{ ok?: boolean }>(doc, { type: 'betterquest:easyaccess:signout' });
  return result?.ok === true;
}

/** Ask the background to pull synced preferences down (after sign-in). */
export async function pullSyncedPreferences(doc?: Document): Promise<boolean> {
  const result = await ask<{ ok?: boolean }>(doc, { type: 'betterquest:easyaccess:pull' });
  return result?.ok === true;
}

export interface GoogleCalendarStatusResult {
  connected: boolean;
  calendarId: string | null;
}

/** Starts the Google consent flow in a new tab (background opens it). */
export async function connectGoogleCalendar(doc?: Document): Promise<EasyAccessResult> {
  const result = await ask<EasyAccessResult>(doc, { type: 'betterquest:gcal:connect' });
  return result?.ok ? { ok: true } : { ok: false, error: result?.error };
}

export async function googleCalendarStatus(doc?: Document): Promise<GoogleCalendarStatusResult> {
  const result = await ask<GoogleCalendarStatusResult>(doc, { type: 'betterquest:gcal:status' });
  return result?.connected ? { connected: true, calendarId: result.calendarId ?? null } : { connected: false, calendarId: null };
}

export async function disconnectGoogleCalendar(doc?: Document): Promise<boolean> {
  const result = await ask<{ ok?: boolean }>(doc, { type: 'betterquest:gcal:disconnect' });
  return result?.ok === true;
}
