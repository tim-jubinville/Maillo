import { config, isNative } from './config';
import type { NativeToken } from './native';

interface TokenResponse {
  access_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface TokenClient {
  requestAccessToken(overrides?: { prompt?: string; login_hint?: string }): void;
}

interface CodeClient {
  requestCode(): void;
}

interface GoogleOAuth2 {
  initTokenClient(cfg: {
    client_id: string;
    scope: string;
    callback: (r: TokenResponse) => void;
    error_callback?: (e: { type: string; message?: string }) => void;
    login_hint?: string;
    include_granted_scopes?: boolean;
  }): TokenClient;
  initCodeClient(cfg: {
    client_id: string;
    scope: string;
    ux_mode: 'popup';
    callback: (r: { code?: string; error?: string; error_description?: string }) => void;
    error_callback?: (e: { type: string; message?: string }) => void;
    login_hint?: string;
    prompt?: string;
    include_granted_scopes?: boolean;
  }): CodeClient;
  revoke(token: string, done?: () => void): void;
}

declare global {
  interface Window {
    google?: { accounts: { oauth2: GoogleOAuth2 } };
  }
}

const SESSION_KEY = 'maillo.session';
const HINT_KEY = 'maillo.hint';

export const SCOPES = (() => {
  const s = [
    'https://www.googleapis.com/auth/gmail.modify',
    'https://www.googleapis.com/auth/gmail.settings.basic',
    // Name and profile photo only, for the account button.
    'https://www.googleapis.com/auth/userinfo.profile'
  ];
  if (config.features.calendar) {
    s.push(
      'https://www.googleapis.com/auth/calendar.events.readonly',
      'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
      'https://www.googleapis.com/auth/calendar.calendars.readonly'
    );
  }
  if (config.features.tasks) s.push('https://www.googleapis.com/auth/tasks');
  if (config.features.notes || config.features.syncSettings || config.features.stickies || config.features.snippets) s.push('https://www.googleapis.com/auth/drive.appdata');
  if (config.features.contactPhotos) {
    s.push(
      'https://www.googleapis.com/auth/contacts.readonly',
      'https://www.googleapis.com/auth/contacts.other.readonly',
      'https://www.googleapis.com/auth/directory.readonly'
    );
  }
  return s;
})();

interface Session {
  token: string;
  expiresAt: number;
}

let session: Session | null = readSession();
let client: TokenClient | null = null;
let pending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;
const listeners = new Set<() => void>();

function readSession(): Session | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null') as Session | null;
    return s && s.expiresAt > Date.now() + 60_000 ? s : null;
  } catch {
    return null;
  }
}

function writeSession(s: Session | null) {
  session = s;
  if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else sessionStorage.removeItem(SESSION_KEY);
  listeners.forEach((l) => l());
}

export function onAuthChange(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function currentToken(): string | null {
  return session && session.expiresAt > Date.now() + 30_000 ? session.token : null;
}

export function tokenExpiresSoon(): boolean {
  return !!session && session.expiresAt - Date.now() < 5 * 60_000;
}

/** The account last signed in on this device (cleared on sign-out). */
export function rememberedAccount(): string {
  return localStorage.getItem(HINT_KEY) || '';
}

export function rememberAccount(email: string) {
  localStorage.setItem(HINT_KEY, email);
}

let scriptLoading: Promise<void> | undefined;

function loadScript(): Promise<void> {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  return (scriptLoading ??= new Promise<void>((resolve, reject) => {
    const el = document.createElement('script');
    const no = () => {
      // Gone, so that the next try starts over.
      scriptLoading = undefined;
      el.remove();
      reject(new Error('Google sign-in could not load.'));
    };
    const timer = setTimeout(no, 20_000);
    el.addEventListener('load', () => {
      clearTimeout(timer);
      resolve();
    });
    el.addEventListener('error', () => {
      clearTimeout(timer);
      no();
    });
    el.src = 'https://accounts.google.com/gsi/client';
    el.async = true;
    document.head.appendChild(el);
  }));
}

declare const __NATIVE_BUILD__: boolean;
// The iOS app's sign-in (src/native.ts), only built into the app.
const native = (): Promise<typeof import('./native')> => (__NATIVE_BUILD__ ? import('./native') : Promise.reject(new Error('not_native')));

export async function prepareAuth(): Promise<void> {
  if (config.demo || !config.googleClientId) return;
  if (isNative) {
    serverSession = await (await native()).hasNativeSession();
    markDevice(serverSession);
    return;
  }
  const ready = staySignedIn() ? sessionCall({ action: 'ready' }).then((r) => (serverReady = !!(r.ok && r.configured))) : undefined;
  await loadScript();
  await ready;
  client = window.google!.accounts.oauth2.initTokenClient({
    client_id: config.googleClientId,
    scope: SCOPES.join(' '),
    include_granted_scopes: true,
    callback: (r) => {
      const p = pending;
      pending = null;
      if (r.error || !r.access_token) {
        p?.reject(new Error(r.error_description || r.error || 'auth_failed'));
        return;
      }
      writeSession({ token: r.access_token, expiresAt: Date.now() + (r.expires_in ?? 3600) * 1000 });
      p?.resolve(r.access_token);
    },
    error_callback: (e) => {
      const p = pending;
      pending = null;
      p?.reject(new Error(e.type || 'auth_failed'));
    }
  });

}

// ---- Staying signed in (features.staySignedIn, through public/session.php) ----

export const staySignedIn = () => config.features.staySignedIn && !config.demo;
/** Whether sign-in lasts on this device: through session.php, or the iOS app's Keychain. */
export const lastingSignIn = () => staySignedIn() || (isNative && !config.demo);
let renewTimer: number | undefined;
/** Whether this device has a server session (so tokens renew without a Google popup). */
let serverSession = false;

export interface SessionReply {
  ok: boolean;
  error?: string;
  access_token?: string;
  expires_in?: number;
  persistent?: boolean;
  configured?: boolean;
  source?: 'stored' | 'environment' | 'config';
  writable?: boolean;
  crypto?: boolean;
}

export async function sessionCall(fields: Record<string, string>, withToken = false): Promise<SessionReply> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, v);
  if (withToken && session) form.append('token', session.token);
  let res: Response;
  // Every Gmail call waits on a token renewal: one that Safari leaves pending must not hold them up forever.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 25_000);
  try {
    // A login redirect (Cloudflare Access, for one) can't be followed from here: notice it instead of failing.
    res = await fetch('./session.php', { method: 'POST', body: form, credentials: 'same-origin', redirect: 'manual', headers: { 'X-Maillo': '1' }, signal: ctrl.signal });
  } catch {
    clearTimeout(timer);
    return { ok: false, error: 'network' };
  }
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    clearTimeout(timer);
    accessLapsed = true;
    return { ok: false, error: 'access' };
  }
  try {
    const r = (await res.json()) as SessionReply;
    accessLapsed = false;
    return r;
  } catch {
    // An error page from the host or a proxy, not session.php's answer (or the answer stalled).
    return { ok: false, error: ctrl.signal.aborted ? 'network' : 'unavailable' };
  } finally {
    clearTimeout(timer);
  }
}

/** The host's own login in front of Maillo (Cloudflare Access, for one) lapsed: only reloading the page renews it. */
let accessLapsed = false;
export const accessExpired = () => accessLapsed;

/** Answers that mean the server session really ended; anything else (offline, an error page, Google busy) is retried. */
const ENDED = new Set(['no_session', 'not_allowed', 'disabled']);

function useServerToken(r: SessionReply): boolean {
  if (!r.ok || !r.access_token) return false;
  writeSession({ token: r.access_token, expiresAt: Date.now() + (r.expires_in ?? 3600) * 1000 });
  scheduleRenew();
  return true;
}

// Fetch a fresh token a few minutes before this one runs out; no popup needed.
function scheduleRenew() {
  clearTimeout(renewTimer);
  if (!serverSession || !session) return;
  const wait = Math.max(30_000, session.expiresAt - Date.now() - 5 * 60_000);
  renewTimer = window.setTimeout(() => {
    renewFromServer().catch(() => undefined);
  }, wait);
}

let renewing: Promise<boolean> | null = null;

/** A new access token from this device's server session. False when there is none (or it ended). */
export function renewFromServer(): Promise<boolean> {
  if (!lastingSignIn()) return Promise.resolve(false);
  if (renewing) return renewing;
  renewing = (isNative ? renewNative() : renewFromSessionPhp()).finally(() => {
    renewing = null;
  });
  return renewing;
}

async function renewNative(): Promise<boolean> {
  let r: NativeToken | null;
  try {
    r = await (await native()).nativeRefresh(config.googleClientId);
  } catch {
    // Offline: keep the session and try again in a minute.
    serverSession = true;
    clearTimeout(renewTimer);
    renewTimer = window.setTimeout(() => renewFromServer().catch(() => undefined), 60_000);
    return false;
  }
  serverSession = !!r;
  markDevice(serverSession);
  return !!r && useServerToken({ ok: true, ...r });
}

function renewFromSessionPhp(): Promise<boolean> {
  return (async () => {
    const r = await sessionCall({ action: 'token' });
    if (!r.ok && !ENDED.has(r.error ?? '')) {
      // Offline, a host or proxy hiccup, or Google busy: keep the session and try again shortly.
      serverSession = true;
      clearTimeout(renewTimer);
      renewTimer = window.setTimeout(() => renewFromServer().catch(() => undefined), 30_000);
      return false;
    }
    serverSession = !!r.ok;
    markDevice(serverSession);
    return useServerToken(r);
  })();
}

/**
 * A usable access token, renewed quietly from this device's lasting session when it ran out
 * (timers sleep with the computer, so a token often lapses before its renewal ran).
 */
export async function ensureToken(): Promise<string | null> {
  const t = currentToken();
  if (t) return t;
  // Right after start, whether this device has a lasting session isn't confirmed yet: go by last time.
  if ((!serverSession && !hadServerSession()) || config.demo) return null;
  await renewFromServer().catch(() => false);
  return currentToken();
}

export function hasServerSession() {
  return serverSession;
}

const DEVICE_KEY = 'maillo.device';

/** Whether this device had a lasting session last time, known before asking the server (for instant start). */
export function hadServerSession(): boolean {
  return lastingSignIn() && localStorage.getItem(DEVICE_KEY) === '1';
}

function markDevice(on: boolean) {
  if (on) localStorage.setItem(DEVICE_KEY, '1');
  else localStorage.removeItem(DEVICE_KEY);
}

let codeClient: CodeClient | null = null;
let codePending: { resolve: (t: string) => void; reject: (e: Error) => void } | null = null;

function initCode(hint?: string) {
  codeClient = window.google!.accounts.oauth2.initCodeClient({
    client_id: config.googleClientId,
    scope: SCOPES.join(' '),
    ux_mode: 'popup',
    include_granted_scopes: true,
    login_hint: hint,
    // Google only hands out a refresh token when consent is shown, so each device can get its own.
    prompt: hint ? 'consent' : 'select_account consent',
    callback: async (r) => {
      const p = codePending;
      codePending = null;
      if (r.error || !r.code) return p?.reject(new Error(r.error_description || r.error || 'auth_failed'));
      const res = await sessionCall({ action: 'exchange', code: r.code });
      if (!res.ok || !res.access_token) return p?.reject(new Error(res.error || 'auth_failed'));
      serverSession = !!res.persistent;
      markDevice(serverSession);
      useServerToken(res);
      p?.resolve(res.access_token);
    },
    error_callback: (e) => {
      const p = codePending;
      codePending = null;
      p?.reject(new Error(e.type || 'auth_failed'));
    }
  });
}

/** Signs in through session.php so this device stays signed in. Rejects with "no_secret" if the server isn't set up. */
function signInWithCode(switchAccount: boolean): Promise<string> {
  codePending?.reject(new Error('superseded'));
  initCode(switchAccount ? undefined : localStorage.getItem(HINT_KEY) || undefined);
  return new Promise((resolve, reject) => {
    codePending = { resolve, reject };
    codeClient!.requestCode();
  });
}

export function signIn(opts: { switchAccount?: boolean } = {}): Promise<string> {
  if (isNative) {
    if (serverSession && !opts.switchAccount) return renewFromServer().then((ok) => (ok && session ? session.token : signInNative(opts)));
    return signInNative(opts);
  }
  if (!client) return Promise.reject(new Error('auth_not_ready'));
  // Signed in on the server already: no popup needed.
  if (serverSession && !opts.switchAccount) {
    return renewFromServer().then((ok) => (ok && session ? session.token : interactiveSignIn(opts)));
  }
  return interactiveSignIn(opts);
}

function interactiveSignIn(opts: { switchAccount?: boolean }): Promise<string> {
  // Without the client secret on the server, sign-in is the hourly kind.
  if (staySignedIn() && serverReady) return signInWithCode(!!opts.switchAccount);
  return signInPopup(opts);
}

async function signInNative(opts: { switchAccount?: boolean }): Promise<string> {
  const n = await native();
  if (opts.switchAccount && serverSession) await n.nativeSignOut();
  const r = await n.nativeSignIn(config.googleClientId, SCOPES, { hint: localStorage.getItem(HINT_KEY) || undefined, switchAccount: opts.switchAccount });
  serverSession = true;
  markDevice(true);
  useServerToken({ ok: true, ...r });
  return r.access_token;
}

/** Lets Settings switch to the lasting sign-in as soon as the secret is saved. */
export function setServerReady(v: boolean) {
  serverReady = v;
}

let serverReady: boolean | undefined;

function signInPopup(opts: { switchAccount?: boolean } = {}): Promise<string> {
  if (!client) return Promise.reject(new Error('auth_not_ready'));
  pending?.reject(new Error('superseded'));
  return new Promise((resolve, reject) => {
    pending = { resolve, reject };
    const hint = opts.switchAccount ? undefined : localStorage.getItem(HINT_KEY) || undefined;
    client!.requestAccessToken({
      prompt: opts.switchAccount ? 'select_account' : hint ? '' : 'select_account',
      login_hint: hint
    });
  });
}

/**
 * Signs this device out. Google revokes the whole grant when any token is revoked, which would also end
 * every other device's sign-in and push, so only `everywhere` revokes.
 */
export async function signOut(opts: { everywhere?: boolean } = {}): Promise<void> {
  const token = session?.token;
  clearTimeout(renewTimer);
  const ending = isNative
    ? native().then((n) => n.nativeSignOut(!!opts.everywhere))
    : serverSession || opts.everywhere
      ? sessionCall({ action: 'signout', ...(opts.everywhere ? { everywhere: '1' } : {}) }, !!opts.everywhere)
      : undefined;
  serverSession = false;
  markDevice(false);
  await ending;
  writeSession(null);
  localStorage.removeItem(HINT_KEY);
  if (opts.everywhere && token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token);
}

/** Forgets a token Google refused. Only that one: another request may have renewed it in the meantime. */
export function dropSession(token: string) {
  if (session?.token === token) writeSession(null);
}
