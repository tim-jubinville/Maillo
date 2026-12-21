// The iOS app (Capacitor). Sign-in runs in the system's sign-in sheet (ASWebAuthenticationSession) with
// PKCE and the iOS OAuth client, which has no secret. The refresh token never reaches the web view:
// the native plugin (ios/App/App/MailloNativePlugin.swift) keeps it in the Keychain and hands out access tokens.
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { NativeCommand } from './commands';

export interface NativeToken {
  access_token: string;
  expires_in: number;
}

interface MailloNativePlugin {
  /** Opens the sign-in sheet at url and resolves with the URL Google sends back to callbackScheme. */
  authorize(o: { url: string; callbackScheme: string }): Promise<{ url: string }>;
  /** Trades the code for tokens; keeps the refresh token in the Keychain. */
  exchange(o: { clientId: string; code: string; verifier: string; redirectUri: string }): Promise<NativeToken>;
  /** A new access token from the Keychain's refresh token. Rejects with "no_session", "ended" or "network". */
  refresh(o: { clientId: string }): Promise<NativeToken>;
  hasSession(): Promise<{ value: boolean }>;
  /** Removes the refresh token and asks Google to end it. */
  signOut(opts: { revoke: boolean }): Promise<void>;
  /** A tap from the Taptic Engine. */
  haptic(o: { kind: HapticKind }): Promise<void>;
  /** This device's APNs token. Rejects with "permission" when notifications aren't allowed (ask: false never prompts). */
  registerPush(o: { ask: boolean }): Promise<{ token: string; env: 'sandbox' | 'production' }>;
  setBadge(o: { count: number }): Promise<void>;
  addListener(event: 'notificationTap', fn: (d: { threadId: string }) => void): Promise<PluginListenerHandle>;
  /** Which menu bar and keyboard commands apply right now (ios/App/App/MailloViewController.swift). */
  setCommands(o: { enabled: NativeCommand[] }): Promise<void>;
  addListener(event: 'command', fn: (d: { id: string }) => void): Promise<PluginListenerHandle>;
  /**
   * Gets a context menu ready for a long press inside rect (page coordinates, CSS pixels). The system opens it
   * when the press lasts long enough; a pick comes back as a menuPick event (ios/App/App/MailloNativePlugin.swift).
   */
  armMenu(o: { id: string; rect: NativeRect; items: NativeMenuItem[] }): Promise<void>;
  disarmMenu(): Promise<void>;
  addListener(event: 'menuPick', fn: (d: { menu: string; item: string }) => void): Promise<PluginListenerHandle>;
  /** Shows a native toolbar (Liquid Glass) at the bottom of the screen, or replaces its items. */
  setBar(o: { id: string; items: NativeBarItem[]; align?: BarAlign }): Promise<void>;
  clearBar(): Promise<void>;
  /** iPad: a toolbar laid over the page at rect (CSS pixels), with a clear background so its buttons are Liquid Glass. */
  setGlass(o: { id: string; rect: NativeRect; items: NativeBarItem[]; align: GlassAlign; itemsChanged: boolean }): Promise<void>;
  clearGlass(o: { id: string }): Promise<void>;
  /** A tap on a bar button or a pick in one of its menus. */
  addListener(event: 'barPick', fn: (d: { bar: string; item: string }) => void): Promise<PluginListenerHandle>;
  /** How much of the bottom of the screen the bar covers, in CSS pixels (0 when it's hidden). */
  addListener(event: 'barMetrics', fn: (d: { height: number }) => void): Promise<PluginListenerHandle>;
  /** A list in a sheet (half height, drags to full) with search. Resolves with the picked ids; rejects "cancelled". */
  pickSheet(o: { title: string; items: NativeMenuItem[]; multi: boolean }): Promise<{ picked: string[] }>;
  /** Opens a file (base64) in Quick Look, or in the share sheet anchored at the rect (page coordinates, iPad). */
  /** Quick Look ("preview"), the share sheet ("share"), or the Mac's Save dialog ("save"). */
  openFile(o: { name: string; data: string; action: 'preview' | 'share' | 'save' } & Partial<NativeRect>): Promise<void>;
  /** The Mac app: an attachment card under the pointer at rect (page coordinates); dragging from there gives the file. */
  armFileDrag(o: { id: string; rect: NativeRect; name: string; mime: string }): Promise<void>;
  disarmFileDrag(): Promise<void>;
  /** A drag of the armed card started: the app wants the file's bytes. */
  addListener(event: 'fileDragData', fn: (d: { id: string }) => void): Promise<PluginListenerHandle>;
  /** The bytes (base64) for a drag; empty when they couldn't be read. */
  provideFileDrag(o: { id: string; data: string }): Promise<void>;
  /** The Mac app: a new window at hash (the page's address after #), e.g. a message being written ("/compose/…"). */
  openWindow(o: { hash: string; compose: boolean }): Promise<void>;
  /** The Mac app: places in the top strip (page coordinates) that are buttons, not the window's drag area. */
  setTitlebarHoles(o: { rects: NativeRect[] }): Promise<void>;
  /** The Mac app: closes this window (a compose window once its message is sent or closed). */
  closeWindow(): Promise<void>;
  /** A mailto: link opened with the app (the Mac's default email app, or a link from another app). */
  addListener(event: 'mailto', fn: (d: { url: string }) => void): Promise<PluginListenerHandle>;
}


export interface NativeRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One entry of a native menu, as Swift reads it. `children` makes a submenu; with `inline`, a section. */
export interface NativeMenuItem {
  id: string;
  title: string;
  /** An SF Symbols name. */
  symbol?: string;
  /** Tints the symbol (a CSS hex colour), e.g. a label's colour. */
  color?: string;
  destructive?: boolean;
  checked?: boolean;
  disabled?: boolean;
  inline?: boolean;
  children?: NativeMenuItem[];
}

/** A button of the native toolbar. With `menu`, tapping it opens that menu instead. */
export interface NativeBarItem {
  id: string;
  title: string;
  symbol: string;
  pressed?: boolean;
  disabled?: boolean;
  menu?: NativeMenuItem[];
  /** "search": a wide capsule that looks like a search field (the list's bar, as in Mail). */
  kind?: 'search' | 'space';
}

/** Where the bar's buttons sit: grouped in the middle, at the right end, or spread out with space between each. */
export type BarAlign = 'center' | 'trailing' | 'spread';
/** A glass toolbar's buttons: from the leading edge, at the trailing end, or in the middle ("space" items split them). */
export type GlassAlign = 'leading' | 'trailing' | 'center';

export type HapticKind = 'light' | 'medium' | 'soft' | 'selection' | 'success' | 'warning';

const Native = registerPlugin<MailloNativePlugin>('MailloNative');

/** iOS clients sign in through a redirect to their client ID reversed (com.googleusercontent.apps.…). */
function redirectScheme(clientId: string): string {
  return clientId.split('.').reverse().join('.');
}

function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomString(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)));
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Signs in with Google in the system sheet. Rejects with "superseded" if the person cancels. */
export async function nativeSignIn(clientId: string, scopes: string[], opts: { hint?: string; switchAccount?: boolean }): Promise<NativeToken> {
  const scheme = redirectScheme(clientId);
  const redirectUri = `${scheme}:/oauth2redirect`;
  const verifier = randomString();
  const challenge = base64url(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))));
  const state = randomString();
  const q = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: scopes.join(' '),
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
    include_granted_scopes: 'true'
  });
  if (opts.switchAccount || !opts.hint) q.set('prompt', 'select_account');
  else q.set('login_hint', opts.hint);
  let back: URL;
  try {
    back = new URL((await Native.authorize({ url: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, callbackScheme: scheme })).url);
  } catch (e) {
    const m = message(e);
    throw new Error(/cancel/i.test(m) ? 'superseded' : m || 'auth_failed');
  }
  const p = back.searchParams;
  if (p.get('state') !== state) throw new Error('auth_failed');
  const code = p.get('code');
  if (!code) throw new Error(p.get('error') || 'auth_failed');
  return Native.exchange({ clientId, code, verifier, redirectUri });
}

export async function hasNativeSession(): Promise<boolean> {
  try {
    return (await Native.hasSession()).value;
  } catch {
    return false;
  }
}

/** A new access token. Null when there's no session or Google ended it; throws "network" when it can't tell. */
export async function nativeRefresh(clientId: string): Promise<NativeToken | null> {
  try {
    return await Native.refresh({ clientId });
  } catch (e) {
    const m = message(e);
    if (m === 'no_session' || m === 'ended') return null;
    throw new Error('network');
  }
}

export function nativeSignOut(revoke = false): Promise<void> {
  return Native.signOut({ revoke }).catch(() => undefined);
}

/** The ids picked in a native picker sheet, or null when it was cancelled or couldn't open. */
export async function nativePickSheet(title: string, items: NativeMenuItem[], multi: boolean): Promise<string[] | null> {
  try {
    return (await Native.pickSheet({ title, items, multi })).picked;
  } catch {
    return null;
  }
}

/** Quick Look ("preview") or the share sheet ("share") for an attachment. Rejects when it couldn't open. */
export function nativeOpenFile(name: string, data: string, action: 'preview' | 'share' | 'save', rect?: NativeRect): Promise<void> {
  return Native.openFile({ name, data, action, ...rect });
}

export function nativeHaptic(kind: HapticKind): void {
  Native.haptic({ kind }).catch(() => undefined);
}

export async function nativeRegisterPush(ask: boolean): Promise<{ token: string; env: string } | { error: string }> {
  try {
    return await Native.registerPush({ ask });
  } catch (e) {
    return { error: message(e) === 'permission' ? 'permission' : 'register_failed' };
  }
}

export function nativeSetBadge(count: number): void {
  Native.setBadge({ count }).catch(() => undefined);
}

export function onNotificationTap(fn: (threadId: string) => void): void {
  Native.addListener('notificationTap', (d) => fn(d.threadId)).catch(() => undefined);
}

export function nativeSetCommands(enabled: NativeCommand[]): void {
  Native.setCommands({ enabled }).catch(() => undefined);
}

export function nativeArmFileDrag(id: string, rect: NativeRect, name: string, mime: string): void {
  Native.armFileDrag({ id, rect, name, mime }).catch(() => undefined);
}

export function nativeDisarmFileDrag(): void {
  Native.disarmFileDrag().catch(() => undefined);
}

export function onFileDragData(fn: (id: string) => void): void {
  Native.addListener('fileDragData', (d) => fn(d.id)).catch(() => undefined);
}

export function nativeProvideFileDrag(id: string, data: string): void {
  Native.provideFileDrag({ id, data }).catch(() => undefined);
}

export function nativeSetTitlebarHoles(rects: NativeRect[]): void {
  Native.setTitlebarHoles({ rects }).catch(() => undefined);
}

export function nativeOpenWindow(hash: string, compose: boolean): Promise<void> {
  return Native.openWindow({ hash, compose });
}

export function nativeCloseWindow(): void {
  Native.closeWindow().catch(() => undefined);
}

export function onMailto(fn: (url: string) => void): void {
  Native.addListener('mailto', (d) => fn(d.url)).catch(() => undefined);
}

export function onNativeCommand(fn: (id: string) => void): void {
  Native.addListener('command', (d) => fn(d.id)).catch(() => undefined);
}

export function nativeArmMenu(id: string, rect: NativeRect, items: NativeMenuItem[]): void {
  Native.armMenu({ id, rect, items }).catch(() => undefined);
}

export function nativeDisarmMenu(): void {
  Native.disarmMenu().catch(() => undefined);
}

export function onNativeMenuPick(fn: (menu: string, item: string) => void): void {
  Native.addListener('menuPick', (d) => fn(d.menu, d.item)).catch(() => undefined);
}

export function nativeSetBar(id: string, items: NativeBarItem[], align: BarAlign = 'center'): void {
  Native.setBar({ id, items, align }).catch(() => undefined);
}

export function nativeSetGlass(id: string, rect: NativeRect, items: NativeBarItem[], align: GlassAlign, itemsChanged: boolean): Promise<void> {
  return Native.setGlass({ id, rect, items, align, itemsChanged });
}

export function nativeClearGlass(id: string): void {
  Native.clearGlass({ id }).catch(() => undefined);
}

export function onNativeBarPick(pick: (bar: string, item: string) => void): void {
  Native.addListener('barPick', (d) => pick(d.bar, d.item)).catch(() => undefined);
}

export function nativeClearBar(): void {
  Native.clearBar().catch(() => undefined);
}

export function onNativeBar(pick: (bar: string, item: string) => void, metrics: (height: number) => void): void {
  Native.addListener('barPick', (d) => pick(d.bar, d.item)).catch(() => undefined);
  Native.addListener('barMetrics', (d) => metrics(d.height)).catch(() => undefined);
}
