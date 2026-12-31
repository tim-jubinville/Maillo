import { useEffect, useState } from 'preact/hooks';
import { config, isAllowedAccount, isNative, setup } from './config';
import { accessExpired, currentToken, hadServerSession, hasServerSession, lastingSignIn, onAuthChange, prepareAuth, rememberAccount, rememberedAccount, renewFromServer, signIn, signOut, tokenExpiresSoon } from './auth';
import { noteMove } from './suggest';
import { ApiError, AuthRequired, gmailBackend, NetworkError, pool, quotaHeadroom, RateLimited } from './gmail/api';
import {
  buildMime,
  displayName,
  escapeHtml,
  fileToBase64,
  parseMessage,
  releaseQuotedImages,
  strToB64url,
  textToHtml,
  type Address,
  type OutgoingAttachment,
  type ParsedMessage
} from './gmail/mime';
import type { GDraft, GLabel, GMessage, GSendAs, GThread, MailBackend, NotesMap } from './gmail/types';
import { t, type StringKey } from './i18n';
import { belongsInList, CATEGORY_LABEL, inList, listParams, rowFromThread, threadLabels, stripSubjectPrefix, fullDate, type ListFilter, type ThreadRow } from './model';
import { getPrefs, onPrefs, setPrefs, type PanelId } from './prefs';
import type { DragKind } from './dnd';
import { haptic } from './haptics';
import { isNarrow, justSwipedBack, paneMode, sidebarInPlace } from './mobile';
import { Pending, SETTLE } from './pending';
import { startStickies } from './stickies';
import { startSnippets } from './snippets';
import { startSync } from './sync';
import { clearCache, deviceCacheOn, getThread as cachedThread, openCache, putThread, saveMeta, saveRows, type ListSnap, type Warm } from './cache';
import { checkForUpdate, PREPARING_RECHECK } from './updates';
import { CATEGORIES, go, listHash, parseHash, threadHash, type Category, type MailRoute, type Route } from './route';

/** Demo mode's sample mailbox, loaded only in demo mode: every call waits for it the first time. */
function demoApi(): MailBackend {
  const load = () => import('./gmail/demo').then((m) => m.demoBackend);
  return new Proxy({} as MailBackend, {
    get: (_, k) => {
      if (k === 'demo') return true;
      if (typeof k !== 'string' || k === 'then') return undefined;
      return (...args: unknown[]) => load().then((b) => (b[k as keyof MailBackend] as (...x: unknown[]) => unknown)(...args));
    }
  });
}

export const api: MailBackend = config.demo ? demoApi() : gmailBackend;

export interface Toast {
  id: number;
  text: string;
  action?: { label: string; run: () => void };
  timeout: number;
  progress?: boolean;
}

export type ComposeMode = 'new' | 'reply' | 'replyAll' | 'forward' | 'draft';

export interface ComposeAttachment extends OutgoingAttachment {
  id: string;
  size: number;
  loading?: boolean;
}

export interface ComposeState {
  key: number;
  mode: ComposeMode;
  threadId?: string;
  draftId?: string;
  from: string;
  to: Address[];
  cc: Address[];
  bcc: Address[];
  showCc: boolean;
  subject: string;
  html: string;
  quoted: string;
  inReplyTo?: string;
  references?: string;
  attachments: ComposeAttachment[];
  minimized: boolean;
  maximized: boolean;
  /** Shown in its own browser window. */
  popout?: boolean;
  status: 'idle' | 'saving' | 'saved' | 'error';
  /** Opens with the AI draft panel, and writes a draft at once when `run` (the user clicked a Draft button). */
  ai?: { ask: string; run: boolean };
}

export interface ListState {
  key: string;
  rows: ThreadRow[];
  loading: boolean;
  error?: string;
  page: number;
  tokens: (string | undefined)[];
  next?: string;
  estimate?: number;
  /** How many more Gmail lists on this page, not read yet: they're read when scrolled to, or when things are quiet. */
  rest?: number;
}

export interface OpenThread {
  id: string;
  loading: boolean;
  error?: string;
  messages: ParsedMessage[];
  labelIds: string[];
}

export type PileId = 'action' | 'aside';
export const PILES: PileId[] = ['action', 'aside'];

export interface Pile {
  labelId?: string;
  rows: ThreadRow[];
}

export const notesEnabled = config.demo || config.features.notes;

export interface AppState {
  phase: 'boot' | 'signin' | 'denied' | 'ready';
  authError?: string;
  deniedEmail?: string;
  sessionExpired: boolean;
  me: string;
  /** Google profile photo URL for the signed-in account, when available. */
  mePhoto?: string;
  /** Full name of the signed-in Google account. */
  meName?: string;
  /** Contact photo URLs by lower-case email (empty unless features.contactPhotos is on). */
  contactPhotos: Record<string, string>;
  route: Route;
  labels: GLabel[];
  counts: Record<string, number>;
  catNew: Partial<Record<Category, number>>;
  list: ListState;
  selected: Set<string>;
  focusId?: string;
  open?: OpenThread;
  compose?: ComposeState;
  toasts: Toast[];
  panel?: PanelId;
  /** Phones: a side panel app shown full screen, opened from the bottom of the mailbox drawer. Not remembered. */
  sheet?: PanelId;
  sendAs: GSendAs[];
  showKeys: boolean;
  /** Desktop web: the ⌘K command palette is open (Palette.tsx). */
  showPalette: boolean;
  /** A newer release the server can install, from update.php's daily check. */
  update?: { version: string; url: string; canInstall: boolean };
  sidebarOpen: boolean;
  /** iOS app on phones: the search page is open (SearchBox.tsx), like Mail's, with the field above the keyboard. */
  searching: boolean;
  /** The list's filter (the iOS app's list bar). Back to 'all' when another list opens. */
  listFilter: ListFilter;
  recent: Address[];
  piles: Record<PileId, Pile>;
  notes: NotesMap;
  noteEditing?: string;
  /** What is being dragged, so drop targets can show themselves. */
  dragging?: DragKind;
  /** Key of the list the user just emptied themselves, so Inbox Zero can celebrate once. */
  celebrate?: string;
}

const PHOTO_CACHE = 'maillo.contactPhotos';
const PHOTO_TTL = 12 * 60 * 60 * 1000;

let state: AppState = {
  phase: 'boot',
  sessionExpired: false,
  me: '',
  panel: getPrefs().panel || undefined,
  contactPhotos: readPhotoCache(),
  route: parseHash(),
  labels: [],
  counts: {},
  catNew: {},
  list: { key: '', rows: [], loading: true, page: 0, tokens: [undefined] },
  selected: new Set(),
  toasts: [],
  sendAs: [],
  showKeys: false,
  showPalette: false,
  sidebarOpen: false,
  searching: false,
  listFilter: 'all',
  recent: [],
  piles: { action: { rows: [] }, aside: { rows: [] } },
  notes: {}
};

const listeners = new Set<() => void>();

export function getState() {
  return state;
}

export function setState(patch: Partial<AppState> | ((s: AppState) => Partial<AppState>)) {
  const p = typeof patch === 'function' ? patch(state) : patch;
  const panelBefore = state.panel;
  state = { ...state, ...p };
  // Remember the open side panel for next time.
  if ('panel' in p && state.panel !== panelBefore) setPrefs({ panel: state.panel ?? '' });
  listeners.forEach((l) => l());
}

export function onState(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

export function useApp(): AppState {
  const [, force] = useState(0);
  const rendered = state;
  useEffect(() => {
    const fn = () => force((n) => n + 1);
    listeners.add(fn);
    const off = onPrefs(fn);
    // State can change between the first render and this effect (boot() may finish synchronously).
    if (state !== rendered) fn();
    return () => {
      listeners.delete(fn);
      off();
    };
  }, []);
  return state;
}

const LEGACY_ROW_CACHE = 'maillo.rows';
const ROW_CACHE_MAX = 6000;

/** Conversation headers in memory, written through to this device's cache (IndexedDB) a moment after each change. */
class RowCache extends Map<string, ThreadRow> {
  private dirty = new Set<string>();
  private timer: number | undefined;
  set(id: string, row: ThreadRow) {
    super.set(id, row);
    this.touch(id);
    return this;
  }
  delete(id: string) {
    const had = super.delete(id);
    if (had) this.touch(id);
    return had;
  }
  /** Fills the cache from disk without writing it back. */
  load(rows: ThreadRow[]) {
    for (const r of rows) super.set(r.id, r);
  }
  forget() {
    super.clear();
    this.dirty.clear();
    clearTimeout(this.timer);
  }
  private touch(id: string) {
    if (!persist) return;
    this.dirty.add(id);
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.flush(), 1200);
  }
  /** Writes what changed to disk now (also when the page is about to go away). */
  flush() {
    clearTimeout(this.timer);
    if (!persist) return;
    while (this.size > ROW_CACHE_MAX) this.delete(this.keys().next().value!);
    const put: ThreadRow[] = [];
    const remove: string[] = [];
    for (const id of this.dirty) {
      const r = super.get(id);
      if (r) put.push(r);
      else remove.push(id);
    }
    this.dirty.clear();
    return saveRows(put, remove);
  }
}

const rowCache = new RowCache();
/**
 * Conversations Gmail has described since this page opened. What's only remembered from before may have been
 * deleted or moved since, on another device, so it's never added to a list on its own.
 */
const confirmed = new Set<string>();
/**
 * Goes up whenever Maillo loses track of what changed in Gmail (away for more than a week, say). Rows read since then
 * (row.epoch) are still right, because every change after them was followed; older ones have to be read again.
 */
let epoch = 1;

/** Marks a kept row as out of date, for this visit and the next. */
function outdate(id: string) {
  confirmed.delete(id);
  const row = rowCache.get(id);
  if (row?.epoch) rowCache.set(id, { ...row, epoch: undefined });
}

/** Lost track: nothing kept can be trusted without asking. */
function newEpoch() {
  confirmed.clear();
  filled = {};
  epoch++;
  if (persist) saveMeta('epoch', epoch);
}
// Demo mode has its own sample data and never touches the device's cache.
let persist = false;
/** What each list last showed, by list key, so switching back to it is instant. */
let listSnaps: Record<string, ListSnap> = {};

/** Changes Gmail hasn't confirmed, kept on this device: closing or reloading the page must not lose one. */
interface Unsent {
  id: string;
  ops: Op[];
  at: number;
}
let outbox: Unsent[] = [];
/** From the last time the page was open: still to be told to Gmail. */
let leftOver: Unsent[] = [];

function saveOutbox() {
  if (persist) saveMeta('outbox', [...leftOver, ...outbox]);
}

/** Tells Gmail what it wasn't told before the page was closed. */
async function sendLeftOver() {
  const old = leftOver;
  leftOver = [];
  const ids = [...new Set(old.map((x) => x.id))];
  if (!ids.length) return;
  const { failed, error } = await applyOps(ids, (id) => old.filter((x) => x.id === id).flatMap((x) => x.ops));
  if (failed.length) {
    // Shown as done until now, so say that it isn't; the list then shows how things really are.
    failed.forEach((id) => rowCache.delete(id));
    couldNot(error);
  }
}

/** Opens this device's cache for an account: headers, lists, labels, counts and piles from last time. */
async function loadRowCache(me: string): Promise<Warm> {
  if (config.demo) return { rows: [], meta: {} };
  persist = false;
  rowCache.forget();
  confirmed.clear();
  const warm = await openCache(me);
  rowCache.load(warm.rows);
  epoch = Number(warm.meta.epoch) || 1;
  keptHistory = warm.meta.history as string | undefined;
  filled = (warm.meta.filled as Record<string, number> | undefined) ?? {};
  // A day later, whatever it was has been dealt with some other way.
  const unsent = (warm.meta.outbox as Unsent[] | undefined) ?? [];
  leftOver = unsent.filter((x) => Date.now() - x.at < 24 * 3600_000);
  for (const x of leftOver) {
    const row = rowCache.get(x.id);
    if (row) rowCache.load([x.ops.map(opLabels).reduce((r, l) => ({ ...withLabels(r, l.add, l.remove), historyId: undefined }), row)]);
  }
  listSnaps = (warm.meta.lists as Record<string, ListSnap> | undefined) ?? {};
  persist = true;
  clearTimeout(keepTimer);
  keepTimer = keptId = undefined;
  // Its row shows a change that never got through.
  for (const x of unsent) if (!leftOver.includes(x)) outdate(x.id);
  // Headers kept in local storage before 0.6.10 move over once.
  try {
    const old = JSON.parse(localStorage.getItem(LEGACY_ROW_CACHE) || 'null') as { me: string; rows: ThreadRow[] } | null;
    localStorage.removeItem(LEGACY_ROW_CACHE);
    if (old?.me === me.toLowerCase() && Array.isArray(old.rows)) for (const r of old.rows) if (r?.id && !rowCache.has(r.id)) rowCache.set(r.id, { ...r, date: new Date(r.date) });
  } catch {
    /* start empty */
  }
  return warm;
}

function saveListSnap(key: string, snap: ListSnap) {
  listSnaps = { ...listSnaps, [key]: snap };
  // Only the most recent lists are worth keeping.
  const keys = Object.keys(listSnaps);
  if (keys.length > 40) delete listSnaps[keys[0]];
  if (persist) saveMeta('lists', listSnaps);
}

const byNewest = (a: ThreadRow, b: ThreadRow) => b.date.getTime() - a.date.getTime();

/**
 * What a list can show before Gmail answers: how it was last time, minus what has left it since, plus what is known
 * to have joined it. A list never opened before starts from the conversations already known to be in it.
 */
function warmRows(r: MailRoute, key: string): { rows: ThreadRow[]; snap?: ListSnap } | undefined {
  const tabs = getPrefs().tabs;
  const kept = snapRows(key);
  const base = (kept?.rows ?? []).filter((x) => belongsInList(r, x, tabs));
  // Known rows further down than what was listed would leave gaps between them: only newer ones join.
  const oldest = kept?.snap.next || kept?.snap.rest ? Math.min(...base.map((x) => x.date.getTime())) : 0;
  const have = new Set(base.map((x) => x.id));
  const more = r.smart || state.listFilter !== 'all' ? [] : [...rowCache.values()].filter((x) => !have.has(x.id) && confirmed.has(x.id) && x.date.getTime() >= oldest && inList(r, x, tabs) === true);
  const rows = [...base, ...more].sort(byNewest).slice(0, Math.max(base.length, getPrefs().pageSize));
  return rows.length || kept ? { rows, snap: kept?.snap } : undefined;
}

/** A list as it was last time, from the rows still known (nothing when too few are). */
function snapRows(key: string): { rows: ThreadRow[]; snap: ListSnap } | undefined {
  const snap = listSnaps[key];
  if (!snap) return undefined;
  const rows = snap.ids.map((id) => rowCache.get(id)).filter((r): r is ThreadRow => !!r);
  return rows.length >= snap.ids.length * 0.8 ? { rows, snap } : undefined;
}

export async function clearRowCache() {
  persist = false;
  rowCache.forget();
  confirmed.clear();
  listSnaps = {};
  localStorage.removeItem(LEGACY_ROW_CACHE);
  if (!config.demo) await clearCache();
}

/** Changes not yet confirmed by Gmail, or confirmed a moment ago. */
const pending = new Pending();

let settleTimer: number | undefined;

/** Keeps a conversation just read. */
function keepRow(th: GThread, readAt: number): ThreadRow {
  const seen = toRow(th, readAt);
  // With a change of ours that Gmail didn't know about, it's to be read again later.
  const sure = !!seen.historyId;
  const row = sure ? { ...seen, epoch } : seen;
  if (sure) confirmed.add(row.id);
  else confirmed.delete(row.id);
  // Re-insert so the most recently seen rows are the last to be evicted.
  rowCache.delete(row.id);
  rowCache.set(row.id, row);
  return row;
}

/** A conversation as Gmail described it at `readAt`, with the changes it didn't know about yet. */
function toRow(th: GThread, readAt: number): ThreadRow {
  const row = rowFromThread(th, state.me);
  const labelIds = pending.apply(row.id, row.labelIds, readAt);
  if (labelIds !== row.labelIds && !pending.busy) {
    // Gmail lagging behind a change just made, or something new (a reply brought it back): look again once that's clear.
    clearTimeout(settleTimer);
    settleTimer = window.setTimeout(() => state.phase === 'ready' && loadList(false, true), SETTLE + 1000);
  }
  // Without a history id it's read again the next time it's listed.
  return labelIds === row.labelIds ? row : { ...withLabels(row, labelIds, row.labelIds), historyId: undefined };
}

/** Whether the kept row of a listed conversation is as good as reading it again. */
function upToDate(x: { id: string; historyId?: string }): boolean {
  const row = rowCache.get(x.id);
  if (!row) return false;
  if (x.historyId && row.historyId === x.historyId) {
    confirmed.add(x.id);
    if (row.epoch !== epoch) rowCache.set(x.id, { ...row, epoch });
    return true;
  }
  // Every change is followed as it happens: at worst this one is a few seconds ahead of the next look.
  if (!confirmed.has(x.id) || Date.now() - followed > 90_000) return false;
  if (x.historyId && Date.now() - followed > 5_000) lookSoon();
  return true;
}

/**
 * Rows for listed threads, fetching only those that are new or changed since last time (in batches).
 * `onProgress` gets the rows known so far each time a batch arrives, so a long list can show while it loads.
 */
async function fetchRows(
  list: { id: string; historyId?: string }[],
  opts: { urgent?: boolean; onProgress?: (rows: ThreadRow[]) => void } = {}
): Promise<ThreadRow[]> {
  const known = () => list.map((x) => rowCache.get(x.id)).filter((r): r is ThreadRow => !!r);
  const stale = list.filter((x) => !upToDate(x));
  const readAt = Date.now();
  const keep = (th: GThread | undefined) => {
    if (th) keepRow(th, readAt);
  };
  if (stale.length) {
    const ths = await api.getThreads(
      stale.map((x) => x.id),
      {
        priority: opts.urgent,
        // Kept as they come: if the rest can't be read now, these needn't be paid for again.
        onChunk: (got) => {
          got.forEach(keep);
          opts.onProgress?.(known());
        }
      }
    );
    ths.forEach(keep);
  }
  return known();
}

export { fetchRows };
let toastSeq = 1;
let listSeq = 0;
let openSeq = 0;

export function toast(text: string, opts: Partial<Omit<Toast, 'id' | 'text'>> = {}) {
  const id = toastSeq++;
  const item: Toast = { id, text, timeout: opts.timeout ?? 6000, action: opts.action, progress: opts.progress };
  setState((s) => {
    // Something under way ("Sending… Undo") stays until it's done, whatever else happens meanwhile.
    const all = [...s.toasts, item];
    const passing = all.filter((x) => !x.progress).slice(-3);
    return { toasts: all.filter((x) => x.progress || passing.includes(x)) };
  });
  if (item.timeout > 0) setTimeout(() => dismissToast(id), item.timeout);
  return id;
}

export function dismissToast(id: number) {
  setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
}

function fail(e: unknown) {
  if (e instanceof AuthRequired) {
    // Another call may have renewed the token in the meantime.
    if (!currentToken()) setState({ sessionExpired: true });
    return;
  }
  const msg = e instanceof Error ? e.message : String(e);
  toast(t('toast.error', { msg }));
}

export async function boot() {
  window.addEventListener('hashchange', onHash);
  let lastRenew = 0;
  window.addEventListener('pointerdown', () => {
    if (config.demo || state.phase !== 'ready' || !tokenExpiresSoon() || Date.now() - lastRenew < 60_000) return;
    lastRenew = Date.now();
    signIn().catch(() => undefined);
  }, true);
  // Timers sleep with the tab or the computer; catch up when it's back.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && hasServerSession() && (tokenExpiresSoon() || !currentToken())) renewFromServer().catch(() => undefined);
  });
  onAuthChange(() => {
    if (config.demo || state.phase !== 'ready') return;
    if (currentToken()) {
      // A token came back (renewed quietly, or from signing in): drop the banner and catch up on what was missed.
      if (state.sessionExpired) {
        setState({ sessionExpired: false });
        checkNow();
      }
      recover();
      return;
    }
    // With a lasting session, a lapsed token is renewed quietly instead of asking to sign in.
    if (hasServerSession()) {
      renewFromServer().then((ok) => {
        if (ok) setState({ sessionExpired: false });
        // Not an answer yet (offline, just woken up): it's tried again on its own, no need to ask.
        else if (!currentToken() && (!hasServerSession() || accessExpired())) setState({ sessionExpired: true });
      });
      return;
    }
    setState({ sessionExpired: true });
  });
  watchHover();
  if (config.demo) return start();
  if (!config.googleClientId || (setup && !setup.ready)) return setState({ phase: 'signin' });
  // Signed in on this device before: show the mail it kept right away, while Google confirms the sign-in.
  const known = rememberedAccount();
  if (known && (currentToken() || hadServerSession())) await showCached(known);
  // Google's sign-in script is only needed for the sign-in window: with a lasting session, mail doesn't wait for it.
  const prepared = prepareAuth().then(
    () => undefined,
    (e: unknown) => e
  );
  if (currentToken()) {
    if (lastingSignIn()) renewFromServer().catch(() => undefined);
    return start();
  }
  if (hadServerSession()) {
    if (await renewFromServer().catch(() => false)) return start();
    // Couldn't ask (offline, a host hiccup): keep what's on screen, and keep trying.
    if (hasServerSession() && !accessExpired()) return start();
  }
  const failed = await prepared;
  if (lastingSignIn() && !accessExpired() && (await renewFromServer().catch(() => false))) return start();
  if (shownFrom && state.phase === 'ready') {
    // The host's own login ran out: the kept mail stays, with the button that gets through it.
    if (accessExpired()) return setState({ sessionExpired: true });
    // Offline with mail kept on this device: keep showing it, and sign in again once back online.
    if (!navigator.onLine) {
      window.addEventListener('online', () => location.reload(), { once: true });
      return;
    }
  }
  setState({ phase: 'signin', authError: failed ? (failed instanceof Error ? failed.message : String(failed)) : undefined });
}

export async function signInClick(switchAccount = false) {
  setState({ authError: undefined });
  // The host's own login (Cloudflare Access) lapsed: only a page load gets through it. Kept mail shows again at once.
  if (!switchAccount && state.phase === 'ready' && accessExpired()) {
    location.reload();
    return;
  }
  if (switchAccount) {
    await clearRowCache();
    sessionStorage.removeItem(PHOTO_CACHE);
    setState({ contactPhotos: {} });
  }
  try {
    await signIn({ switchAccount });
    if (state.phase === 'ready') {
      setState({ sessionExpired: false });
      refresh();
      return;
    }
    await start();
  } catch (e) {
    const m = e instanceof Error ? e.message : '';
    if (m !== 'superseded') setState({ authError: t('auth.failed') });
  }
}

export async function signOutClick(everywhere = false) {
  await signOut({ everywhere }).catch(() => undefined);
  await clearRowCache();
  sessionStorage.removeItem(PHOTO_CACHE);
  location.hash = '';
  location.reload();
}

/** The account whose kept mail is on screen (instant start), before Google has confirmed the sign-in. */
let shownFrom = '';

/** Instant start: the inbox (and open conversation) as they were last time, from this device's cache. */
async function showCached(account: string) {
  const warm = await loadRowCache(account);
  const r = parseHash();
  const key = r.view === 'mail' ? listHash(r) : '';
  const list = r.view === 'mail' && listSnaps[key] ? warmRows(r, key) : undefined;
  if (r.view === 'mail' && !list) return;
  const m = warm.meta as { labels?: GLabel[]; counts?: Record<string, number>; sendAs?: GSendAs[]; user?: { name?: string; photo?: string }; piles?: Record<PileId, { labelId?: string; ids: string[] }> };
  const piles = { ...state.piles };
  for (const p of PILES) {
    const kept = m.piles?.[p];
    if (kept) piles[p] = { labelId: kept.labelId, rows: kept.ids.map((id) => rowCache.get(id)).filter((x): x is ThreadRow => !!x) };
  }
  shownFrom = account.toLowerCase();
  setState({
    phase: 'ready',
    me: account,
    route: r,
    labels: m.labels ?? [],
    counts: m.counts ?? {},
    sendAs: m.sendAs ?? [],
    meName: m.user?.name,
    mePhoto: m.user?.photo,
    piles,
    ...(list ? { list: { key, rows: list.rows, loading: false, page: 0, tokens: [undefined], next: list.snap?.next, estimate: list.snap?.estimate } } : {})
  });
  if (r.view === 'mail' && r.thread) openThread(r.thread, false, true);
}

/** Up to where Gmail's change log was followed the last time the page was open. */
let keptHistory: string | undefined;

/**
 * Asks Gmail what changed while Maillo was closed (a few quota units). Everything else kept on this device is then
 * known to be right, and needn't be read again (40 units a conversation).
 */
async function catchUp() {
  const from = keptHistory;
  keptHistory = undefined;
  // What was kept without a point to go on from can't be followed up.
  if (!from) {
    newEpoch();
    return keepHistory();
  }
  try {
    const h = await api.history(from, undefined, 4);
    if (h.threadIds) h.threadIds.forEach(outdate);
    else newEpoch();
    for (const r of rowCache.values()) if (r.epoch === epoch) confirmed.add(r.id);
    if (h.historyId) historyId = h.historyId;
    lastCheck = followed = Date.now();
    keepHistory();
  } catch (e) {
    if (e instanceof AuthRequired) throw e;
    // No answer: the next look goes on from the same point. Meanwhile kept rows are checked one by one as they're listed.
    if (e instanceof NetworkError || e instanceof RateLimited) historyId = from;
    else newEpoch();
  }
}

let keepTimer: number | undefined;

/**
 * Remembers how far the change log was followed, once what it said has been dealt with. The rows it's about go to disk
 * first; starting from too early a point only means reading a few again.
 */
function keepHistory() {
  const id = historyId;
  if (!persist || !id || keepTimer || id === keptId) return;
  keepTimer = window.setTimeout(async () => {
    const mine = keepTimer;
    await rowCache.flush();
    if (keepTimer !== mine) return;
    keepTimer = undefined;
    if (persist) saveMeta('history', (keptId = id));
  }, 2000);
}
let keptId: string | undefined;

let starting: Promise<void> | undefined;
let startTimer: number | undefined;
let startTries = 0;

function start(): Promise<void> {
  clearTimeout(startTimer);
  return (starting ??= startNow().finally(() => (starting = undefined)));
}

/** Google couldn't be reached at start: try again by itself, soon at first, then every minute, and when back online. */
function startAgain() {
  const again = () => {
    window.removeEventListener('online', again);
    start();
  };
  clearTimeout(startTimer);
  startTimer = window.setTimeout(again, Math.min(60_000, 2000 * 2 ** startTries++));
  window.addEventListener('online', again, { once: true });
}

async function startNow() {
  try {
    const p = await api.profile();
    if (!isAllowedAccount(p.emailAddress)) {
      // Not allowed here: drop Maillo's access to that account entirely.
      signOut({ everywhere: true });
      setState({ phase: 'denied', deniedEmail: p.emailAddress });
      return;
    }
    if (!config.demo) rememberAccount(p.emailAddress);
    checkAccountOnServer(p.emailAddress);
    historyId = p.historyId;
    const warm = state.phase === 'ready' && shownFrom === p.emailAddress.toLowerCase();
    if (!warm) {
      // Another account's kept mail must not stay on screen.
      if (state.phase === 'ready') setState({ list: { key: '', rows: [], loading: true, page: 0, tokens: [undefined] }, labels: [], counts: {}, piles: { action: { rows: [] }, aside: { rows: [] } }, open: undefined });
      await loadRowCache(p.emailAddress);
    }
    await catchUp();
    shownFrom = '';
    setState({ phase: 'ready', me: p.emailAddress, route: parseHash(), sessionExpired: false });
    startTries = 0;
    sendLeftOver();
    // The list first, and ahead of everything else: the rest can wait the moment it takes.
    // With the kept list on screen, it's refreshed quietly instead of showing a spinner.
    const listed = loadList(true, warm && !!state.list.rows.length && state.list.key === listKey(state.route), true);
    loadLabels().then(() => loadPiles());
    const r = state.route;
    if (r.view === 'mail' && r.thread) openThread(r.thread);
    await listed;
    startPolling();
    loadSendAs();
    loadUserInfo();
    loadContactPhotos();
    loadNotes();
    startSync(api);
    startStickies(api);
    startSnippets(api);
    watchForUpdates();
    fillQuietly();
  } catch (e) {
    const msg = e instanceof NetworkError || !(e instanceof AuthRequired) ? (e instanceof Error ? e.message : String(e)) : undefined;
    // A busy or unreachable Google is no reason to sign out: mail kept on this device stays on screen meanwhile.
    if (!(e instanceof AuthRequired) && (currentToken() || hasServerSession())) {
      startAgain();
      if (state.phase === 'ready') return;
    } else if (state.phase === 'ready' && accessExpired()) return setState({ sessionExpired: true });
    setState({ phase: 'signin', authError: msg });
  }
}

const ALLOWED_KEY = 'maillo.allowed';

/**
 * With maillo-config.php the browser doesn't know who is allowed, so it asks config.php once a day per
 * account, without holding up the inbox. Only an explicit "not allowed" signs out; Google still guards the mail.
 */
async function checkAccountOnServer(email: string) {
  if (!config.accountCheck || config.demo) return;
  const mark = `${email.toLowerCase()}|${new Date().toDateString()}`;
  if (localStorage.getItem(ALLOWED_KEY) === mark) return;
  try {
    const form = new FormData();
    form.set('action', 'check_account');
    form.set('token', currentToken() ?? '');
    const r = await fetch('./config.php', { method: 'POST', body: form, credentials: 'same-origin' });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (r.ok && j?.ok) localStorage.setItem(ALLOWED_KEY, mark);
    else if (j?.error === 'not_allowed') {
      localStorage.removeItem(ALLOWED_KEY);
      await clearRowCache();
      await signOut({ everywhere: true }).catch(() => undefined);
      setState({ phase: 'denied', deniedEmail: email, open: undefined });
    }
  } catch {
    /* can't tell: carry on */
  }
}

// Optional: installs or sessions without the profile scope keep the initial.
// Kept for the browser session only, like the sign-in token, so a reload doesn't refetch every contact.
function readPhotoCache(): Record<string, string> {
  try {
    const c = JSON.parse(sessionStorage.getItem(PHOTO_CACHE) || 'null') as { at: number; photos: Record<string, string> } | null;
    return c && typeof c.photos === 'object' ? c.photos : {};
  } catch {
    return {};
  }
}

async function loadContactPhotos() {
  if (!config.features.contactPhotos) return;
  try {
    const c = JSON.parse(sessionStorage.getItem(PHOTO_CACHE) || 'null') as { at: number } | null;
    if (c && Date.now() - c.at < PHOTO_TTL) return;
  } catch {
    /* refetch */
  }
  try {
    const photos = await api.contactPhotos();
    setState({ contactPhotos: photos });
    try {
      sessionStorage.setItem(PHOTO_CACHE, JSON.stringify({ at: Date.now(), photos }));
    } catch {
      /* storage full: keep them in memory */
    }
  } catch {
    /* initials stay */
  }
}

async function loadUserInfo() {
  try {
    const u = await api.userInfo();
    if (u.picture && /^https:\/\//.test(u.picture)) setState({ mePhoto: u.picture });
    if (u.name?.trim()) setState({ meName: u.name.trim() });
    if (persist) saveMeta('user', { name: state.meName, photo: state.mePhoto });
  } catch {
    /* keep the initial */
  }
}

// Safari's own back swipe (and the browser's back gesture elsewhere) already animates the page: note when one
// happens, so the phone slide doesn't play a second time after it.
let uaGestureAt = 0;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', (e) => {
    if ((e as PopStateEvent & { hasUAVisualTransition?: boolean }).hasUAVisualTransition) uaGestureAt = performance.now();
  });
  // A drag that starts at the screen's edge and moves sideways (not a tap on the back button there).
  let startX = -1;
  let dragging = false;
  const edge = (e: TouchEvent) => {
    const x = e.touches[0]?.clientX ?? e.changedTouches[0]?.clientX ?? 0;
    if (e.type === 'touchstart') {
      startX = x < 30 || x > window.innerWidth - 30 ? x : -1;
      dragging = false;
    } else if (e.type === 'touchmove' && startX >= 0 && Math.abs(x - startX) > 12) dragging = true;
    if (dragging) uaGestureAt = performance.now();
  };
  for (const t of ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const) window.addEventListener(t, edge, { capture: true, passive: true });
}

function onHash() {
  const prev = state.route;
  const next = parseHash();
  // Phones: opening or closing a conversation slides like a native mail app (push and pop).
  const d = document as Document & { startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<void> } };
  const sliding =
    !!d.startViewTransition &&
    state.phase === 'ready' &&
    prev.view === 'mail' &&
    next.view === 'mail' &&
    !prev.thread !== !next.thread &&
    performance.now() - uaGestureAt > 800 &&
    !justSwipedBack() &&
    isNarrow() &&
    window.matchMedia('(prefers-reduced-motion: no-preference)').matches;
  if (!sliding) return applyHash(prev, next);
  const root = document.documentElement;
  root.dataset.slide = next.thread ? 'push' : 'pop';
  d.startViewTransition!(async () => {
    applyHash(prev, next);
    // Let Preact render the new view before the transition takes its picture.
    await new Promise((r) => setTimeout(r, 0));
  }).finished.finally(() => delete root.dataset.slide);
}

function applyHash(prev: Route, next: Route) {
  setState({ route: next, sidebarOpen: false, showKeys: false, showPalette: false, sheet: undefined });
  if (state.phase !== 'ready' || next.view !== 'mail') return;
  if (prev.view !== 'mail' || listHash(prev) !== listHash(next)) {
    setState({ selected: new Set(), listFilter: 'all', list: { ...state.list, page: 0, tokens: [undefined] } });
    loadList(true);
  }
  if (next.thread && next.thread !== state.open?.id) openThread(next.thread);
  if (!next.thread) {
    // One still on its way must not open (and be marked read) after it was closed.
    openSeq++;
    if (state.open) setState({ open: undefined });
  }
}

let pollTimer: number | undefined;
let historyId: string | undefined;
let mailVersion = 0;
let seenVersion = 0;
let lastCheck = 0;
/** When the change log was last followed up to the present (unlike lastCheck, never reset to look again sooner). */
let followed = 0;
let checking: Promise<number> | null = null;
/** Conversations Gmail said changed, not on screen yet; 'all' when it couldn't say which. */
let changed: Set<string> | 'all' = new Set();

/** How often Gmail is asked for changes: a look costs 2 quota units (of 6,000 a minute). */
const POLL_VISIBLE = 10_000;
const POLL_HIDDEN = 60_000;
/** More changes than this at once, and the list is simply loaded again. */
const FEW = 40;

const hasChanged = () => changed === 'all' || changed.size > 0;

function addChanged(more: Iterable<string> | 'all') {
  if (more === 'all' || changed === 'all') changed = 'all';
  else changed = new Set([...changed, ...more]);
}

/**
 * Asks Gmail what changed since the last look (2 quota units, instead of reloading
 * the list, piles and counts). Returns a version number that goes up with each change; calls
 * within a few seconds of each other share one check.
 */
export function pollChanges(): Promise<number> {
  if (checking) return checking;
  if (Date.now() - lastCheck < 5_000) return Promise.resolve(mailVersion);
  checking = (async () => {
    try {
      if (!historyId) {
        historyId = (await api.profile()).historyId;
        addChanged('all');
        mailVersion++;
      } else {
        const h = await api.history(historyId, undefined, 4);
        if (h.changed) {
          addChanged(h.threadIds ?? 'all');
          mailVersion++;
        }
        historyId = h.historyId ?? (h.changed ? (await api.profile()).historyId : historyId);
      }
      lastCheck = followed = Date.now();
    } catch (e) {
      if (e instanceof AuthRequired) throw e;
      // No answer: the next look starts from the same point, so nothing is missed. Any other refusal can't tell.
      if (!(e instanceof NetworkError || e instanceof RateLimited)) {
        addChanged('all');
        mailVersion++;
      }
    } finally {
      checking = null;
    }
    return mailVersion;
  })();
  return checking;
}

/** The mailbox's history id as of the last check (undefined before the first one). */
export function currentHistoryId(): string | undefined {
  return historyId;
}

/** When Gmail was last asked whether anything changed (0 before the first look). */
export function lastChecked(): number {
  return lastCheck;
}

/** Looks for changes right away (a push said new mail arrived), skipping the usual few seconds between checks. */
export function checkNow() {
  lastCheck = 0;
  pollTick();
}

let lookTimer: number | undefined;

/** Looks for changes in a moment: something seemed newer than what's known. */
function lookSoon() {
  if (lookTimer) return;
  lookTimer = window.setTimeout(() => {
    lookTimer = undefined;
    checkNow();
  }, 500);
}

async function pollTick() {
  if (state.phase !== 'ready' || shownFrom) return;
  if (state.sessionExpired) {
    // With a lasting session, keep trying quietly instead of waiting for the Reconnect button.
    if (!hasServerSession() || !(await renewFromServer().catch(() => false))) return;
    setState({ sessionExpired: false });
  }
  try {
    const v = await pollChanges();
    recover();
    if (v === seenVersion) return hasChanged() ? undefined : keepHistory();
    seenVersion = v;
    const what = changed;
    changed = new Set();
    if (!(await showChanges(what))) {
      // Didn't get through: the next look picks it up again.
      addChanged(what);
      seenVersion = -1;
    } else if (!hasChanged()) keepHistory();
  } catch (e) {
    fail(e);
  }
}

/** What failed for want of a connection or a sign-in, rather than because Gmail said no: worth trying again. */
const stuck = { open: false, list: false };
const cutOff = (e: unknown) => e instanceof NetworkError || e instanceof AuthRequired;

/** Opens or loads again what got stuck on an error while the connection or the sign-in was away. */
function recover() {
  if (state.phase !== 'ready' || !currentToken()) return;
  if (state.open?.error && stuck.open) openThread(state.open.id);
  if (state.list.error && stuck.list) loadList(false, state.list.rows.length > 0);
  if (state.compose?.status === 'error') saveDraft();
}

let relistTimer: number | undefined;

/** Loads the list again a little later, once changes have settled. */
function relistSoon(ms: number) {
  clearTimeout(relistTimer);
  relistTimer = window.setTimeout(() => {
    if (state.phase !== 'ready') return;
    if (pending.busy) return relistSoon(ms);
    loadList(false, true);
    loadPiles();
  }, ms);
}

/**
 * Puts what changed in the mailbox on screen: new mail, mail read or moved elsewhere. Only those conversations are
 * read, straight from the change log, so new mail doesn't wait for the whole list (nor for Gmail to list it).
 * False when Google couldn't be reached.
 */
async function showChanges(what: Set<string> | 'all'): Promise<boolean> {
  if (what !== 'all' && !what.size) return true;
  if (what === 'all' || what.size > FEW) {
    if (what === 'all') newEpoch();
    else what.forEach(outdate);
    loadPiles();
    loadLabels();
    return loadList(false, true);
  }
  const readAt = Date.now();
  let ths: (GThread | undefined)[];
  const ids = [...what];
  try {
    ths = await api.getThreads(ids, { priority: true });
  } catch (e) {
    if (e instanceof AuthRequired) fail(e);
    return false;
  }
  const rows = new Map<string, ThreadRow>();
  const touched = new Set<string>();
  let unsure = false;
  ths.forEach((th, i) => {
    const before = knownRow(ids[i]);
    before?.labelIds.forEach((l) => touched.add(l));
    if (!th?.messages?.length) return outdate(ids[i]), void (unsure = true);
    const row = keepRow(th, readAt);
    row.labelIds.forEach((l) => touched.add(l));
    if (!before) unsure = true;
    rows.set(row.id, row);
  });
  const swap = (list: ThreadRow[]) => list.map((x) => rows.get(x.id) ?? x);
  const r = state.route;
  if (r.view === 'mail' && state.list.key === listKey(r) && rows.size) {
    const tabs = getPrefs().tabs;
    const all = swap(state.list.rows).filter((x) => !rows.has(x.id) || belongsInList(r, x, tabs));
    const have = new Set(all.map((x) => x.id));
    const last = state.list.next || state.list.rest ? Math.min(...all.map((x) => x.date.getTime())) : 0;
    const fits = (x: ThreadRow) => state.listFilter === 'all' || (state.listFilter === 'unread' ? x.unread : x.starred);
    if (state.list.page === 0) for (const x of rows.values()) if (!have.has(x.id) && inList(r, x, tabs) === true && fits(x) && x.date.getTime() >= last) all.push(x);
    const next = byDate(all);
    setState({ list: { ...state.list, rows: next }, recent: collectRecent([...rows.values()]) });
    if (state.list.page === 0) saveListSnap(state.list.key, { ids: next.map((x) => x.id), next: state.list.next, estimate: state.list.estimate, rest: state.list.rest });
    prefetchTop(next);
  }
  const piles = { ...state.piles };
  for (const p of PILES) {
    const id = piles[p].labelId;
    if (!id) continue;
    const kept = swap(piles[p].rows).filter((x) => !rows.has(x.id) || (x.labelIds.includes(id) && !x.labelIds.includes('TRASH')));
    const have = new Set(kept.map((x) => x.id));
    const joined = [...rows.values()].filter((x) => !have.has(x.id) && x.labelIds.includes(id) && !x.labelIds.includes('TRASH'));
    piles[p] = { ...piles[p], rows: joined.length ? byDate([...kept, ...joined]) : kept };
  }
  setState({ piles });
  // A reply to the conversation being read shows in it.
  const open = state.open && ths.find((th) => th?.id === state.open!.id);
  if (open && (open.messages?.length ?? 0) !== state.open!.messages.length) openThread(open.id, true);
  // A label made somewhere else since the labels were read.
  if ([...touched].some((l) => /^Label_/.test(l) && !state.labels.some((x) => x.id === l))) loadLabels();
  else loadCounts(unsure ? undefined : [...touched]).catch(() => undefined);
  // Gmail's own list has the last word (searches and views depend on it).
  relistSoon(r.view === 'mail' && (r.q !== undefined || r.smart) ? 500 : 5_000);
  return true;
}

function startPolling() {
  clearInterval(pollTimer);
  seenVersion = mailVersion;
  // Out of sight it still looks once a minute, so mail is already there on coming back.
  let last = Date.now();
  pollTimer = window.setInterval(() => {
    if (document.visibilityState !== 'visible' && Date.now() - last < POLL_HIDDEN - 1000) return;
    last = Date.now();
    pollTick();
  }, POLL_VISIBLE);
  // start() runs again after signing in again or coming back online: listen only once.
  if (pollListening) return;
  pollListening = true;
  const back = () => {
    if (document.visibilityState === 'visible') pollTick();
  };
  document.addEventListener('visibilitychange', back);
  // Switching back from another window keeps the tab "visible" the whole time: focus is the only sign.
  window.addEventListener('focus', back);
  // Phones restore a page from memory without reloading it.
  window.addEventListener('pageshow', back);
  window.addEventListener('online', () => checkNow());
  window.addEventListener('pagehide', () => rowCache.flush());
}

let pollListening = false;

export async function loadLabels() {
  try {
    const labels = await api.listLabels();
    setState({ labels });
    if (persist) saveMeta('labels', labels);
    await loadCounts();
  } catch (e) {
    // The labels already shown still work; a dropped connection isn't worth a message then.
    if (!(e instanceof NetworkError && state.labels.length)) fail(e);
  }
}

let countsTimer: number | undefined;
let countsWaiters: (() => void)[] = [];
let countsFor: Set<string> | 'all' = new Set();
let catAt = 0;
let catKey = '';

/** Label counts (all, or the given labels'), coalesced: several calls in quick succession make one batched request. */
function loadCounts(ids?: string[]): Promise<void> {
  if (!ids || countsFor === 'all') countsFor = 'all';
  else ids.forEach((id) => (countsFor as Set<string>).add(id));
  return new Promise((resolve) => {
    countsWaiters.push(resolve);
    clearTimeout(countsTimer);
    countsTimer = window.setTimeout(async () => {
      const done = countsWaiters;
      const which = countsFor;
      countsWaiters = [];
      countsFor = new Set();
      try {
        await loadCountsNow(which);
      } catch (e) {
        if (e instanceof AuthRequired) fail(e);
      }
      done.forEach((d) => d());
    }, 300);
  });
}

async function loadCountsNow(which: Set<string> | 'all') {
  const all = ['INBOX', 'DRAFT', 'SPAM', ...state.labels.filter((l) => l.type === 'user').map((l) => l.id)];
  const ids = which === 'all' ? all : all.filter((id) => which.has(id));
  const mark = pending.mark;
  const details = ids.length ? await api.getLabels(ids) : [];
  // Counted before a change went through: what's on screen is newer. Count again once it has.
  if (pending.since(mark)) {
    if (!pending.busy) loadCounts(ids);
    return;
  }
  // One that didn't answer keeps its figure.
  const counts: Record<string, number> = { ...state.counts };
  details.forEach((d) => {
    if (!d) return;
    counts[d.id] = d.id === 'DRAFT' ? d.threadsTotal ?? 0 : d.threadsUnread ?? 0;
  });
  setState({ counts });
  if (persist) saveMeta('counts', counts);
  const r = state.route;
  if (!getPrefs().tabs || r.view !== 'mail' || r.folder !== 'inbox' || r.q !== undefined) return;
  // The "N new" figures on the category tabs cost 10 units each, so refresh them at most once a minute unless mail changed.
  const key = `${mailVersion}:${counts.INBOX ?? 0}`;
  if (key === catKey && Date.now() - catAt < 60_000) return;
  catKey = key;
  catAt = Date.now();
  const est = await pool(CATEGORIES.filter((c) => c !== 'primary'), 4, (c) =>
    api.listThreads({ labelIds: ['INBOX', CATEGORY_LABEL[c], 'UNREAD'], maxResults: 1 }).then((x) => [c, x.resultSizeEstimate ?? 0] as const).catch(() => [c, 0] as const)
  );
  setState({ catNew: Object.fromEntries(est) });
}

async function loadSendAs() {
  try {
    const sendAs = await api.listSendAs();
    setState({ sendAs });
    if (persist) saveMeta('sendAs', sendAs);
  } catch {
    /* empty */
  }
}

/** A list's name: its address, plus the filter it's shown through. */
function listKey(r: Route): string {
  return listHash(r) + (state.listFilter === 'all' ? '' : `?filter=${state.listFilter}`);
}

/** Loads the list being shown. `silent`: a refresh behind what's on screen. Resolves to false when Google couldn't be reached. */
export async function loadList(reset = false, silent = false, urgent = !silent): Promise<boolean> {
  const r = state.route;
  if (r.view !== 'mail') return true;
  const key = listKey(r);
  const mine = ++listSeq;
  const page = reset ? 0 : state.list.page;
  const tokens = reset ? [undefined] : state.list.tokens;
  const tabs = getPrefs().tabs;
  // Switching to a list shows at once what's known of it; the fresh one replaces it when it arrives.
  const warm = !silent && state.list.key !== key && page === 0 ? warmRows(r, key) : undefined;
  if (!silent) setState({ list: { ...state.list, key, loading: true, error: undefined, page, tokens, rows: state.list.key === key ? state.list.rows : warm?.rows ?? [], ...(state.list.key === key ? {} : { next: warm?.snap?.next, estimate: warm?.snap?.estimate, rest: undefined }) } });
  const mark = pending.mark;
  let listed: Listed[] = [];
  try {
    let res = await api.listThreads({ ...listParams(r, tabs, state.listFilter), pageToken: tokens[page], maxResults: getPrefs().pageSize }, { priority: urgent });
    // Mailboxes Gmail never sorted into categories have no Primary label: fall back to Gmail's search.
    if (!res.threads?.length && !page && tabs && r.q === undefined && !r.label && !r.smart && (r.folder ?? 'inbox') === 'inbox' && r.category === 'primary')
      res = await api.listThreads({ q: `in:inbox category:primary${state.listFilter === 'all' ? '' : ` is:${state.listFilter}`}`, maxResults: getPrefs().pageSize }, { priority: urgent });
    const ids = (listed = res.threads ?? []);
    if (page === 0 && mine === listSeq && state.list.key === key && !pending.since(mark)) {
      // Kept from last time and not listed any more: deleted or moved elsewhere meanwhile. It goes now, without
      // waiting for the headers of the others.
      const now = new Set(ids.map((x) => x.id));
      const still = state.list.rows.filter((x) => now.has(x.id) || confirmed.has(x.id));
      if (still.length < state.list.rows.length) setState({ list: { ...state.list, rows: still, loading: state.list.loading || !still.length } });
    }
    // A list being waited on shows what's known right away, then the first screenful as soon as it's read.
    // The rest is read when scrolled to, or when things are quiet (fillList): 50 conversations at once would take
    // a third of the minute's quota, and leave too little to open one.
    const known = () => knownPart(ids).filter((x) => belongsInList(r, x, tabs));
    const showPart = () => {
      const part = known();
      // Never trade a fuller list on screen (last time's, kept on this device) for a partial one.
      if (mine !== listSeq || !part.length || (state.list.key === key && state.list.rows.length >= part.length)) return;
      setState({ list: { ...state.list, key, rows: byDate(part) } });
    };
    if (!silent) showPart();
    await fetchRows(ids.slice(0, screenful()), { urgent, onProgress: silent ? undefined : showPart });
    const rows = byDate(known());
    const rest = ids.length - knownPart(ids).length;
    if (mine !== listSeq) return true;
    clearTimeout(retryTimer);
    if (pending.since(mark)) {
      // Something was archived, moved or brought back while this was being read: it may be missing here or listed
      // for nothing. What's on screen is right, so leave it, and read the list again once things settle.
      relistSoon(1000);
      if (silent && state.list.key === key && !state.list.loading) return true;
    }
    // Emptied by hand: step back to the page before, which has taken its place.
    if (!rows.length && page > 0) {
      setState({ list: { ...state.list, page: page - 1 } });
      return loadList(false, false);
    }
    const visible = new Set(rows.map((x) => x.id));
    if (page === 0 && state.listFilter === 'all') {
      // Remembered as being here, yet not listed: no longer to be trusted until Gmail describes it again.
      const last = (res.nextPageToken || rest) && rows.length ? rows[rows.length - 1].date.getTime() : 0;
      for (const id of confirmed) {
        const x = rowCache.get(id);
        if (x && !visible.has(id) && x.date.getTime() >= last && inList(r, x, tabs)) confirmed.delete(id);
      }
    }
    const selected = new Set([...state.selected].filter((id) => visible.has(id)));
    const recent = collectRecent(rows);
    setState({ list: { key, rows, loading: false, page, tokens, next: res.nextPageToken, estimate: res.resultSizeEstimate, rest }, selected, recent });
    filling = { key, ids };
    fillSoon();
    if (page === 0 && !config.demo) saveListSnap(key, { ids: rows.map((x) => x.id), next: res.nextPageToken, estimate: res.resultSizeEstimate, rest });
    prefetchTop(rows);
    return true;
  } catch (e) {
    if (mine !== listSeq) return false;
    if (e instanceof AuthRequired) fail(e);
    const limited = e instanceof RateLimited;
    // Try again shortly when it's only Google's rate limit.
    if (limited) {
      clearTimeout(retryTimer);
      retryTimer = window.setTimeout(() => loadList(false, true), 15_000);
      // Meanwhile, the part that could be read is better than nothing.
      const part = knownPart(listed).filter((x) => belongsInList(r, x, tabs));
      if (part.length > state.list.rows.length) setState({ list: { ...state.list, key, rows: byDate(part) } });
    }
    stuck.list = cutOff(e);
    // What's on screen stays there: an error only takes its place when there is nothing to show.
    const error = limited ? t('list.rateLimited') : e instanceof AuthRequired ? t('auth.expired') : e instanceof Error ? e.message : String(e);
    setState({ list: { ...state.list, key, loading: false, error: (silent || limited) && state.list.rows.length ? undefined : error } });
    return false;
  }
}

type Listed = { id: string; historyId?: string };

/** What's read at a time: about a phone's screen (480 units). Half of it when the minute's quota is running low. */
const SCREENFUL = 12;
const screenful = () => (config.demo ? 50 : quotaHeadroom() < TIGHT ? SCREENFUL / 2 : SCREENFUL);
/** Below this share of the quota, what's left is for opening messages and lists. */
const TIGHT = 0.3;

/** The listed conversations already known, from the top down to the first one that isn't: no gaps to fill in later. */
function knownPart(ids: Listed[]): ThreadRow[] {
  const out: ThreadRow[] = [];
  for (const x of ids) {
    const row = rowCache.get(x.id);
    if (!row) break;
    out.push(row);
  }
  return out;
}

/** The list on screen, as Gmail gave it: what of it still has to be read. */
let filling: { key: string; ids: Listed[] } = { key: '', ids: [] };
let fillTimer: number | undefined;
let fillWaits = 0;
/** What's being read now: someone scrolling down doesn't wait for what's read quietly. */
let fillBusy: 'quiet' | 'urgent' | undefined;

/** Reads the next conversations of the list on screen. `urgent`: someone scrolled down to them. */
export async function fillList(urgent = true): Promise<void> {
  const { key, ids } = filling;
  const r = state.route;
  if (fillBusy === 'urgent' || (fillBusy && !urgent)) return fillSoon();
  if (r.view !== 'mail' || state.list.key !== key || listKey(r) !== key) return;
  const todo = ids.filter((x) => !upToDate(x)).slice(0, SCREENFUL);
  if (!todo.length) return;
  if (!config.demo && quotaHeadroom() < TIGHT && fillWaits++ < 5) {
    clearTimeout(fillTimer);
    fillTimer = window.setTimeout(() => fillList(urgent), 3000);
    return;
  }
  fillWaits = 0;
  const busy = (fillBusy = urgent ? 'urgent' : 'quiet');
  try {
    await fetchRows(todo, { urgent });
    // One Gmail can't give (deleted since) mustn't hold up those after it.
    const gone = new Set(todo.filter((x) => !rowCache.has(x.id)).map((x) => x.id));
    if (filling.ids === ids && gone.size) filling = { key, ids: ids.filter((x) => !gone.has(x.id)) };
  } catch (e) {
    if (fillBusy === busy) fillBusy = undefined;
    if (e instanceof AuthRequired) return fail(e);
    // Someone is at the bottom of the list, waiting.
    clearTimeout(fillTimer);
    fillTimer = window.setTimeout(() => fillList(urgent), urgent ? 5000 : 20_000);
    return;
  }
  if (fillBusy === busy) fillBusy = undefined;
  if (filling.key !== key || state.list.key !== key) return;
  const part = knownPart(filling.ids);
  const have = new Map(state.list.rows.map((x) => [x.id, x]));
  for (const x of part) if (have.has(x.id) || belongsInList(r, x, getPrefs().tabs)) have.set(x.id, x);
  const rows = byDate([...have.values()]);
  const rest = filling.ids.length - part.length;
  setState({ list: { ...state.list, rows, rest }, recent: collectRecent(part) });
  if (state.list.page === 0 && !config.demo) saveListSnap(key, { ids: rows.map((x) => x.id), next: state.list.next, estimate: state.list.estimate, rest });
  fillSoon();
}

/** Goes on reading the list while nothing else needs the quota. */
function fillSoon() {
  clearTimeout(fillTimer);
  if (!filling.ids.some((x) => !upToDate(x))) return;
  fillTimer = window.setTimeout(() => {
    if (config.demo || (!fillBusy && document.visibilityState === 'visible' && quotaHeadroom() >= 0.6 && !state.open?.loading)) fillList(false);
    else fillSoon();
  }, config.demo ? 0 : 2500);
}

let retryTimer: number | undefined;

/** Newest first, by the date each row shows (Gmail's order can differ when a thread has drafts or chats). */
function byDate(rows: ThreadRow[]): ThreadRow[] {
  return [...rows].sort(byNewest);
}

function pileLabelName(p: PileId): string {
  return p === 'aside' ? config.setAsideLabel : config.actionLabel;
}

function setPile(p: PileId, pile: Pile) {
  setState((st) => ({ piles: { ...st.piles, [p]: pile } }));
}

function findPileLabel(p: PileId, labels = state.labels): string | undefined {
  const name = pileLabelName(p).toLowerCase();
  return labels.find((l) => l.type === 'user' && l.name.toLowerCase() === name)?.id;
}

async function loadPile(p: PileId) {
  const labelId = state.piles[p].labelId ?? findPileLabel(p);
  if (labelId?.startsWith('pending:')) return;
  if (!labelId) return setPile(p, { rows: [] });
  try {
    const mark = pending.mark;
    const res = await api.listThreads({ labelIds: [labelId], maxResults: 100 });
    const rows = (await fetchRows(res.threads ?? [])).filter((x) => x.labelIds.includes(labelId) && !x.labelIds.includes('TRASH'));
    // Read while something was being moved: what's on screen is right.
    if (pending.since(mark)) return relistSoon(1000);
    setPile(p, { labelId, rows });
    if (persist) saveMeta('piles', Object.fromEntries(PILES.map((x) => [x, { labelId: state.piles[x].labelId, ids: state.piles[x].rows.map((r) => r.id) }])));
  } catch (e) {
    if (e instanceof AuthRequired) fail(e);
  }
}

export function loadPiles() {
  return Promise.all(PILES.map(loadPile));
}

async function ensurePileLabel(p: PileId): Promise<string> {
  const cur = state.piles[p].labelId;
  const known = (cur && !cur.startsWith('pending:') ? cur : undefined) ?? findPileLabel(p);
  if (known) return known;
  const l = await api.createLabel(pileLabelName(p));
  setState((st) => ({ labels: [...st.labels, l], piles: { ...st.piles, [p]: { ...st.piles[p], labelId: l.id } } }));
  return l.id;
}

/** Swaps a stand-in label id for the real one everywhere it's shown. */
function renameLocalLabel(from: string, to: string) {
  const fix = (r: ThreadRow) => (r.labelIds.includes(from) ? { ...r, labelIds: r.labelIds.map((l) => (l === from ? to : l)) } : r);
  const piles = { ...state.piles };
  for (const p of PILES) piles[p] = { ...piles[p], rows: piles[p].rows.map(fix) };
  const o = state.open;
  setState({
    piles,
    list: { ...state.list, rows: state.list.rows.map(fix) },
    open: o && o.labelIds.includes(from) ? { ...o, labelIds: o.labelIds.map((l) => (l === from ? to : l)) } : o
  });
  for (const [id, r] of rowCache) if (r.labelIds.includes(from)) rowCache.set(id, fix(r));
}

export function pileOf(labelIds: string[]): PileId | undefined {
  return PILES.find((p) => {
    const id = state.piles[p].labelId;
    return !!id && labelIds.includes(id);
  });
}

export function pileLabelIds(): string[] {
  return PILES.map((p) => state.piles[p].labelId).filter((x): x is string => !!x);
}

export async function loadNotes() {
  if (!notesEnabled) return;
  try {
    setState({ notes: await api.loadNotes() });
  } catch (e) {
    if (e instanceof AuthRequired) return fail(e);
    toast(t('note.loadFailed'));
  }
}

let noteQueue: Promise<void> = Promise.resolve();

// Re-reads the file before writing so a note saved on another device isn't overwritten.
export function setNote(threadId: string, text: string, opts: { undo?: boolean } = {}) {
  const prev = state.notes[threadId];
  const clean = text.replace(/\s+$/, '');
  const notes = { ...state.notes };
  if (clean.trim()) notes[threadId] = { text: clean, updated: Date.now() };
  else delete notes[threadId];
  setState({ notes, noteEditing: undefined });
  const entry = notes[threadId];
  noteQueue = noteQueue.then(async () => {
    try {
      const remote = await api.loadNotes();
      if (entry) remote[threadId] = entry;
      else delete remote[threadId];
      await api.saveNotes(remote);
      setState({ notes: { ...remote } });
      if (!entry && prev && opts.undo !== false)
        toast(t('note.deleted'), { action: { label: t('toast.undo'), run: () => setNote(threadId, prev.text, { undo: false }) } });
    } catch (e) {
      if (e instanceof AuthRequired) return fail(e);
      toast(t('note.saveFailed'));
      const back = { ...state.notes };
      if (prev) back[threadId] = prev;
      else delete back[threadId];
      setState({ notes: back });
    }
  });
}

function collectRecent(rows: ThreadRow[]): Address[] {
  const map = new Map(state.recent.map((a) => [a.email.toLowerCase(), a]));
  for (const r of rows) for (const a of [r.firstFrom, r.lastFrom, ...r.recipients]) {
    if (a.email && a.email.toLowerCase() !== state.me.toLowerCase() && !/no-?reply/i.test(a.email)) map.set(a.email.toLowerCase(), a);
  }
  return [...map.values()].slice(-400);
}

export function nextPage() {
  if (!state.list.next) return;
  const tokens = [...state.list.tokens];
  tokens[state.list.page + 1] = state.list.next;
  setState({ list: { ...state.list, tokens, page: state.list.page + 1 } });
  loadList();
}

export function prevPage() {
  if (state.list.page === 0) return;
  setState({ list: { ...state.list, page: state.list.page - 1 } });
  loadList();
}

export function refresh(silent = false) {
  loadList(false, silent);
  loadPiles();
  loadCounts().catch(() => undefined);
  if (state.open && !silent) openThread(state.open.id, true);
}

function openFrom(id: string, th: GThread, readAt: number, row?: ThreadRow): OpenThread {
  const messages = (th.messages ?? []).map(parseMessage);
  return { id, loading: false, messages, labelIds: row ? row.labelIds : pending.apply(id, threadLabels(messages), readAt) };
}

/** Whether a kept conversation holds the same messages as its row says (being read or labelled doesn't change those). */
function sameContent(th: GThread, row: ThreadRow): boolean {
  if (row.historyId && th.historyId === row.historyId) return true;
  if (!confirmed.has(row.id) || Date.now() - followed > 90_000) return false;
  const was = rowFromThread(th, state.me);
  return !row.hasDraft && !was.hasDraft && was.count === row.count && was.starred === row.starred && was.date.getTime() === row.date.getTime();
}

let openTimer: number | undefined;

/**
 * Opens a conversation. A copy kept on this device shows at once; when it's as new as the list says
 * (same history id), Google isn't asked again. Offline, the kept copy stays on screen.
 */
export async function openThread(id: string, quiet = false, cacheOnly = false) {
  const mine = ++openSeq;
  const row = state.list.rows.find((x) => x.id === id) ?? rowCache.get(id);
  const showing = () => state.open?.id === id && state.open.messages.length > 0;
  // Already on screen (kept mail shown at start, a refresh): it stays while the newer copy loads.
  const asked = !showing();
  if (asked) setState({ open: { id, loading: true, messages: [], labelIds: [] }, focusId: id });
  const cached = asked ? await cachedThread(id) : undefined;
  if (mine !== openSeq) return;
  // Kept for an unknown time: only changes still on their way are newer for certain.
  if (cached) setState({ open: openFrom(id, cached, row?.historyId === cached.historyId ? Date.now() : 0, row && confirmed.has(id) ? row : undefined) });
  const fresh = !!cached && !!row && sameContent(cached, row);
  if (cacheOnly || fresh) {
    if (fresh && !cacheOnly) {
      markOpenedRead(id, cached!, row!.unread);
      prefetchAround(id);
    }
    return;
  }
  const readAt = Date.now();
  try {
    const get = () => api.getThread(id, 'full', { priority: asked || !quiet });
    const th = await (prefetching.get(id)?.catch(get) ?? get());
    if (mine !== openSeq) return;
    putThread(th);
    setState({ open: openFrom(id, th, readAt) });
    // A reply that came in by itself is read once someone is there to read it.
    if (!quiet || (document.visibilityState === 'visible' && document.hasFocus())) markOpenedRead(id, th);
    if (!quiet) prefetchAround(id);
  } catch (e) {
    if (mine !== openSeq) return;
    if (e instanceof AuthRequired) fail(e);
    if (showing()) return;
    if (e instanceof RateLimited) {
      // Google wants a pause, which passes: it stays on its way rather than ending in an error.
      clearTimeout(openTimer);
      openTimer = window.setTimeout(() => state.open?.id === id && !showing() && openThread(id, quiet), 3000);
      return;
    }
    stuck.open = cutOff(e);
    setState({ open: { id, loading: false, messages: [], labelIds: [], error: e instanceof AuthRequired ? t('auth.expired') : e instanceof Error ? e.message : String(e) } });
  }
}

function markOpenedRead(id: string, th: GThread, unread = (th.messages ?? []).some((m) => m.labelIds?.includes('UNREAD'))) {
  if (!unread) return;
  const op = { add: [], remove: ['UNREAD'] };
  const snap = snapshot([id]);
  const labels = [...(snap.rows.get(id)?.labelIds ?? [])];
  applyLocal([id], op, false);
  applyOps([id], op).then(({ failed }) => {
    // Left unread, then, without a message about something nobody asked for.
    if (failed.length) restore(snap);
    else loadCounts(labels);
  });
  // The kept copy reads as read too (it's refreshed next time, its history id having moved on).
  putThread({ ...th, messages: th.messages?.map((m) => ({ ...m, labelIds: m.labelIds?.filter((l) => l !== 'UNREAD') })) });
}

let prefetchTimer: number | undefined;

/** Conversations being fetched ahead of time, so opening one that's on its way waits for it instead of asking twice. */
const prefetching = new Map<string, Promise<GThread>>();

function canPrefetch(min = 0.5) {
  return !config.demo && deviceCacheOn() && navigator.onLine && document.visibilityState === 'visible' && quotaHeadroom() >= min && !!currentToken();
}

/** Fetches a whole conversation into this device's cache unless the kept copy is already current. */
async function prefetchThread(id: string, priority = false): Promise<void> {
  if (prefetching.has(id) || state.open?.id === id) return;
  const row = rowCache.get(id);
  const c = await cachedThread(id);
  if (c && row && sameContent(c, row)) return;
  if (prefetching.has(id)) return;
  const p = api.getThread(id, 'full', { priority });
  prefetching.set(id, p);
  try {
    putThread(await p);
  } catch {
    /* fetched again when opened */
  } finally {
    prefetching.delete(id);
  }
}

let topTimer: number | undefined;

/**
 * Once a list has loaded and things are quiet, fetches its first few unread (then newest) conversations,
 * so opening them shows the kept copy at once. 120 quota units each, only with plenty of room to spare.
 */
function prefetchTop(rows: ThreadRow[]) {
  clearTimeout(topTimer);
  if (!persist) return;
  topTimer = window.setTimeout(async () => {
    const pick = [...rows.slice(0, 12).filter((r) => r.unread), ...rows.slice(0, 6)];
    const seen = new Set<string>();
    for (const r of pick) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      if (seen.size > 3 || !canPrefetch(0.6)) return;
      await prefetchThread(r.id);
    }
  }, 1500);
}

let hoverTimer: number | undefined;
let hoverFor = '';

/**
 * Pointing at a conversation or a folder for a moment starts loading it, so the click that usually
 * follows finds it ready. Touch screens start on touch, a fraction of a second before the tap lands.
 */
function watchHover() {
  if (typeof document === 'undefined' || config.demo) return;
  const target = (e: Event): string => {
    const el = e.target as HTMLElement | null;
    const row = el?.closest?.<HTMLElement>('.row[data-id]');
    if (row?.dataset.id) return 't:' + row.dataset.id;
    const a = el?.closest?.<HTMLAnchorElement>('a[href^="#/"]');
    return a ? 'l:' + a.getAttribute('href') : '';
  };
  const run = (k: string, pressed = false) => {
    if (state.phase !== 'ready' || !k) return;
    if (k.startsWith('t:')) {
      // A press is about to open it: it goes first, like opening it does.
      if (pressed ? canPrefetch(0.1) : canPrefetch()) prefetchThread(k.slice(2), pressed);
    } else prefetchList(k.slice(2));
  };
  document.addEventListener('pointerover', (e) => {
    if ((e as PointerEvent).pointerType === 'touch') return;
    const k = target(e);
    if (k === hoverFor) return;
    hoverFor = k;
    clearTimeout(hoverTimer);
    if (k) hoverTimer = window.setTimeout(() => run(k), 120);
  });
  document.addEventListener('pointerdown', (e) => run(target(e), true), { passive: true });
}

const listWarm = new Map<string, number>();

/** Reads a screenful of a list that isn't on screen. True when all of its first page is known. */
async function readAhead(r: MailRoute, key: string): Promise<boolean> {
  const tabs = getPrefs().tabs;
  const res = await api.listThreads({ ...listParams(r, tabs), maxResults: getPrefs().pageSize });
  const ids: Listed[] = res.threads ?? [];
  await fetchRows(ids.filter((x) => !upToDate(x)).slice(0, SCREENFUL));
  if (state.list.key === key) return false;
  const part = knownPart(ids);
  const rest = ids.length - part.length;
  saveListSnap(key, { ids: byDate(part.filter((x) => belongsInList(r, x, tabs))).map((x) => x.id), next: res.nextPageToken, estimate: res.resultSizeEstimate, rest });
  return ids.every(upToDate);
}

/** When each label was last read through, so a day passes before it's looked at again. */
let filled: Record<string, number> = {};
let quietTimer: number | undefined;
let touchedAt = 0;

/**
 * Little by little, while Maillo is open and nobody is doing anything, reads the first page of every label and
 * folder, so they open from this device. A screenful every 30 seconds at most (about 600 units), and only with most of
 * the minute's quota free: the phone and other tabs share it. What's read is kept, and followed through the change log.
 */
function fillQuietly() {
  if (config.demo || quietTimer) return;
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchmove']) document.addEventListener(type, () => (touchedAt = Date.now()), { passive: true });
  quietTimer = window.setInterval(async () => {
    if (state.phase !== 'ready' || pending.busy || !persist || Date.now() - touchedAt < 8000 || !canPrefetch(0.75)) return;
    const hash = [
      '#/inbox',
      ...state.labels
        .filter((l) => l.type === 'user' && l.labelListVisibility !== 'labelHide')
        .sort((a, b) => (state.counts[b.id] ?? 0) - (state.counts[a.id] ?? 0))
        .map((l) => `#/label/${encodeURIComponent(l.id)}`),
      '#/sent',
      '#/starred'
    ].find((h) => Date.now() - (filled[h] ?? 0) > 24 * 3600_000 && h !== state.list.key);
    const r = hash ? parseHash(hash) : undefined;
    if (!hash || r?.view !== 'mail') return;
    try {
      if (!(await readAhead(r, listHash(r)))) return;
    } catch (e) {
      // Another time; one Gmail refuses mustn't hold up the others.
      if (e instanceof NetworkError || e instanceof RateLimited || e instanceof AuthRequired) return;
    }
    if (persist) {
      filled = { ...filled, [hash]: Date.now() };
      saveMeta('filled', filled);
    }
  }, 30_000);
}

/** Loads a folder or label's first page into this device's cache, so switching to it shows it at once. */
async function prefetchList(hash: string) {
  const r = parseHash(hash);
  if (r.view !== 'mail' || r.thread || r.q !== undefined) return;
  const key = listHash(r);
  if (key === state.list.key || Date.now() - (listWarm.get(key) ?? 0) < 60_000 || !canPrefetch(0.6)) return;
  listWarm.set(key, Date.now());
  try {
    await readAhead(r, key);
  } catch {
    listWarm.delete(key);
  }
}

/**
 * Fetches the conversations either side of the open one, so the ribbon arrows (and j/k) open them at once.
 * Only while online and visible, and only when the minute's Gmail quota has plenty of room (20 units at most).
 */
function prefetchAround(id: string) {
  clearTimeout(prefetchTimer);
  prefetchTimer = window.setTimeout(async () => {
    const rows = state.list.rows;
    const i = rows.findIndex((r) => r.id === id);
    if (i < 0 || state.open?.id !== id) return;
    for (const n of [rows[i + 1], rows[i - 1]]) {
      if (!n || !navigator.onLine || document.visibilityState !== 'visible' || quotaHeadroom() < 0.5 || state.open?.id !== id) return;
      const c = await cachedThread(n.id);
      if (c && sameContent(c, n)) continue;
      try {
        await prefetchThread(n.id);
      } catch {
        return;
      }
    }
  }, 500);
}

export function openRow(id: string) {
  const r = state.route;
  if (r.view !== 'mail') return;
  const row = state.list.rows.find((x) => x.id === id);
  const draftOnly = row && row.hasDraft && row.count <= 1 && !row.labelIds.some((l) => ['INBOX', 'SENT', 'SPAM', 'TRASH'].includes(l));
  if (draftOnly) {
    openDraft(id);
    return;
  }
  go(threadHash(r, id));
}

/** The menu button and ⌃⌘S: desktops and wide tablets hide or show the sidebar (remembered); phones and other tablets open the drawer. */
export function toggleSidebar() {
  if (sidebarInPlace()) setPrefs({ sidebarCollapsed: !getPrefs().sidebarCollapsed });
  else setState({ sidebarOpen: !state.sidebarOpen });
}

/** Shows only the unread or starred conversations of the list, or all of them again. */
export function setListFilter(f: ListFilter) {
  if (f === state.listFilter) return;
  setState({ listFilter: f, selected: new Set(), list: { ...state.list, page: 0, tokens: [undefined] } });
  loadList(true);
}

export function closeThread() {
  const r = state.route;
  if (r.view === 'mail') go(listHash(r));
}

function dropRows(ids: string[]) {
  const set = new Set(ids);
  const rows = state.list.rows;
  const idx = rows.findIndex((r) => set.has(r.id));
  const remaining = rows.filter((r) => !set.has(r.id));
  const selected = new Set([...state.selected].filter((x) => !set.has(x)));
  const none = rows.length > 0 && remaining.length === 0;
  const emptied = none && !state.list.next && !state.list.rest && state.list.page === 0;
  // The page is done but there is more mail: it's on its way (run), so this isn't an empty Inbox.
  setState({ list: { ...state.list, rows: remaining, ...(none && !emptied ? { loading: true } : {}) }, selected, ...(emptied ? { celebrate: state.list.key } : {}) });
  if (state.open && set.has(state.open.id)) {
    const nextRow = remaining[Math.min(idx, remaining.length - 1)];
    const r = state.route as MailRoute;
    if (paneMode() === 'right' && nextRow) go(threadHash(r, nextRow.id), true);
    else go(listHash(r), true);
  }
}

type LabelOp = { add: string[]; remove: string[] };
type Op = LabelOp | 'trash' | 'untrash';

function opLabels(op: Op): LabelOp {
  if (op === 'trash') return { add: ['TRASH'], remove: [] };
  if (op === 'untrash') return { add: [], remove: ['TRASH'] };
  return op;
}

/** A row with labels added and removed, and the flags that follow from them. */
function withLabels(r: ThreadRow, add: string[], remove: string[]): ThreadRow {
  const labelIds = [...new Set([...r.labelIds.filter((l) => !remove.includes(l)), ...add])];
  return { ...r, labelIds, unread: labelIds.includes('UNREAD'), starred: labelIds.includes('STARRED'), important: labelIds.includes('IMPORTANT') };
}

/** What the affected conversations looked like before a change, so it can be put back exactly. */
interface Snapshot {
  listKey: string;
  rows: Map<string, ThreadRow>;
  inList: Set<string>;
  piles: Record<PileId, Set<string>>;
  open?: { id: string; labelIds: string[] };
}

function knownRow(id: string): ThreadRow | undefined {
  return state.list.rows.find((x) => x.id === id) ?? PILES.flatMap((p) => state.piles[p].rows).find((x) => x.id === id) ?? rowCache.get(id);
}

function snapshot(ids: string[]): Snapshot {
  const rows = new Map<string, ThreadRow>();
  for (const id of ids) {
    const r = knownRow(id);
    if (r) rows.set(id, r);
  }
  const set = new Set(ids);
  return {
    listKey: state.list.key,
    rows,
    inList: new Set(state.list.rows.filter((r) => set.has(r.id)).map((r) => r.id)),
    piles: Object.fromEntries(PILES.map((p) => [p, new Set(state.piles[p].rows.filter((r) => set.has(r.id)).map((r) => r.id))])) as Record<PileId, Set<string>>,
    open: state.open && set.has(state.open.id) ? { id: state.open.id, labelIds: state.open.labelIds } : undefined
  };
}

// Unread figures beside folders and labels, moved by hand until Gmail's own come back.
function adjustCounts(before: ThreadRow[], after: ThreadRow[]): Record<string, number> {
  const counts = { ...state.counts };
  const live = (r: ThreadRow, l: string) => r.unread && r.labelIds.includes(l) && !r.labelIds.includes('TRASH') && !r.labelIds.includes('SPAM');
  for (let i = 0; i < before.length; i++) {
    for (const l of Object.keys(counts)) {
      if (l === 'DRAFT' || l === 'SPAM') continue;
      const d = Number(live(after[i], l)) - Number(live(before[i], l));
      if (d) counts[l] = Math.max(0, (counts[l] ?? 0) + d);
    }
  }
  return counts;
}

/** Shows a change right away: the list, the piles, the open conversation and the counts. */
function applyLocal(ids: string[], op: Op, drop: boolean) {
  const { add, remove } = opLabels(op);
  const set = new Set(ids);
  const before = ids.map(knownRow).filter((r): r is ThreadRow => !!r);
  const after = before.map((r) => withLabels(r, add, remove));
  const changed = new Map(after.map((r) => [r.id, r]));
  for (const r of after) rowCache.set(r.id, { ...r, historyId: undefined });
  const gone = add.includes('TRASH') || add.includes('SPAM');
  const piles = { ...state.piles };
  for (const p of PILES) {
    const labelId = piles[p].labelId;
    let rows = piles[p].rows.map((r) => changed.get(r.id) ?? r);
    if (labelId && (remove.includes(labelId) || gone)) rows = rows.filter((r) => !set.has(r.id));
    if (labelId && add.includes(labelId) && !gone) {
      const present = new Set(rows.map((r) => r.id));
      rows = [...after.filter((r) => !present.has(r.id)), ...rows];
    }
    piles[p] = { ...piles[p], rows };
  }
  const o = state.open;
  const open = o && set.has(o.id) ? { ...o, labelIds: [...new Set([...o.labelIds.filter((l) => !remove.includes(l)), ...add])] } : o;
  setState({ piles, open, counts: adjustCounts(before, after) });
  if (drop) dropRows(ids);
  else setState({ list: { ...state.list, rows: state.list.rows.map((r) => changed.get(r.id) ?? r) } });
}

/** Puts the affected conversations (or only some of them) back as they were, leaving everything else alone. */
function restore(snap: Snapshot, only?: string[]) {
  const ids = new Set([...snap.rows.keys()].filter((id) => !only || only.includes(id)));
  const was = [...snap.rows.values()].filter((r) => ids.has(r.id));
  const counts = adjustCounts(was.map((r) => knownRow(r.id) ?? r), was);
  for (const r of was) rowCache.set(r.id, { ...r, historyId: undefined });
  const piles = { ...state.piles };
  for (const p of PILES) {
    const back = [...snap.piles[p]].filter((id) => ids.has(id)).map((id) => snap.rows.get(id)).filter((r): r is ThreadRow => !!r);
    piles[p] = { ...piles[p], rows: byDate([...piles[p].rows.filter((r) => !ids.has(r.id)), ...back]) };
  }
  const patch: Partial<AppState> = { piles, counts };
  if (state.list.key === snap.listKey) {
    const back = [...snap.inList].filter((id) => ids.has(id)).map((id) => snap.rows.get(id)).filter((r): r is ThreadRow => !!r);
    patch.list = { ...state.list, loading: false, rows: byDate([...state.list.rows.filter((r) => !ids.has(r.id)), ...back]) };
  }
  if (snap.open && ids.has(snap.open.id) && state.open?.id === snap.open.id) patch.open = { ...state.open, labelIds: snap.open.labelIds };
  setState(patch);
}

function tellGmail(id: string, op: Op): Promise<void> {
  return op === 'trash' ? api.trashThread(id) : op === 'untrash' ? api.untrashThread(id) : api.modifyThread(id, op.add, op.remove);
}

/** Tells Gmail about a change to each conversation. Resolves to the ones it didn't go through for, and why. */
async function applyOps(ids: string[], op: Op | ((id: string) => Op[])): Promise<{ failed: string[]; error?: unknown }> {
  const failed: string[] = [];
  let error: unknown;
  await pool(ids, 6, async (id) => {
    const ops = typeof op === 'function' ? op(id) : [op];
    const labels = ops.map(opLabels);
    const unsent: Unsent = { id, ops, at: Date.now() };
    outbox.push(unsent);
    saveOutbox();
    try {
      await pending.run(id, labels.flatMap((x) => x.add), labels.flatMap((x) => x.remove), async () => {
        for (const o of ops) await tellGmail(id, o);
      });
    } catch (e) {
      // Deleted for good somewhere else: nothing left to change, and nothing to put back.
      if (e instanceof ApiError && e.status === 404) return void rowCache.delete(id);
      failed.push(id);
      error = e;
    } finally {
      outbox = outbox.filter((x) => x !== unsent);
      saveOutbox();
    }
  });
  return { failed, error };
}

/** For one conversation, what gives it back exactly the labels it had. */
function inverseOps(snap: Snapshot, id: string, op: Op): Op[] {
  const had = snap.rows.get(id)?.labelIds;
  // Gmail takes a conversation out of the Inbox when it's trashed, and doesn't put it back by itself.
  if (op === 'trash') return ['untrash', ...(had?.includes('INBOX') ? [{ add: ['INBOX'], remove: [] }] : [])];
  if (op === 'untrash') return ['trash'];
  if (!had) return [{ add: op.remove, remove: op.add }];
  return [{ add: op.remove.filter((l) => had.includes(l)), remove: op.add.filter((l) => !had.includes(l)) }];
}

/** Google refused a change to some conversations: put those back and say so. */
function rollback(snap: Snapshot, e: unknown, failed?: string[]) {
  restore(snap, failed);
  couldNot(e);
}

/** Says that a change didn't go through. */
function couldNot(e: unknown) {
  if (e instanceof AuthRequired) fail(e);
  toast(e instanceof NetworkError ? t('toast.error', { msg: e.message }) : t('toast.rolledBack'), { timeout: 10_000 });
  relistSoon(1000);
}

async function run(ids: string[], op: Op, opts: { drop: boolean; message?: string }) {
  if (!ids.length) return;
  const snap = snapshot(ids);
  applyLocal(ids, op, opts.drop);
  const { add, remove } = opLabels(op);
  const labels = [...new Set([...add, ...remove, ...[...snap.rows.values()].flatMap((r) => r.labelIds)])];
  // Said, and undoable, at once: Google catches up behind it.
  const said = opts.message
    ? toast(opts.message, {
        action: {
          label: t('toast.undo'),
          run: async () => {
            const redo = snapshot(ids);
            restore(snap);
            const r = await applyOps(ids, (id) => inverseOps(snap, id, op));
            if (r.failed.length) rollback(redo, r.error, r.failed);
            loadCounts(labels);
          }
        }
      })
    : 0;
  const { failed, error } = await applyOps(ids, op);
  if (failed.length) {
    if (failed.length === ids.length) dismissToast(said);
    rollback(snap, error, failed);
  }
  loadCounts(labels);
  // Going through a full page: bring up what comes next before it runs out.
  const l = state.list;
  if (opts.drop && failed.length < ids.length && l.rows.length < 10 && (l.next || l.rest || l.page > 0 || l.loading)) loadList(false, l.rows.length > 0);
}

function currentFolder(): string | undefined {
  const r = state.route;
  return r.view === 'mail' ? r.folder : undefined;
}

/**
 * True when a conversation should act as trashed: all of it is in the trash, or the Trash folder is
 * open (a conversation with only some messages trashed still shows there, and gets Restore).
 */
export function inTrash(labelIds: string[]): boolean {
  return labelIds.includes('TRASH') || currentFolder() === 'trash';
}

export const actions = {
  archive(ids: string[]) {
    haptic('medium');
    const f = currentFolder();
    run(ids, { add: [], remove: ['INBOX'] }, { drop: f === 'inbox' || !!(state.route as MailRoute).label || f === undefined, message: t('toast.archived', { n: ids.length }) });
  },
  moveToInbox(ids: string[]) {
    run(ids, { add: ['INBOX'], remove: ['SPAM'] }, { drop: currentFolder() === 'spam', message: t('toast.restored') });
  },
  trash(ids: string[]) {
    if (currentFolder() === 'trash') return;
    run(ids, 'trash', { drop: true, message: t('toast.trashed', { n: ids.length }) });
  },
  restore(ids: string[]) {
    run(ids, 'untrash', { drop: true, message: t('toast.restored') });
  },
  spam(ids: string[]) {
    run(ids, { add: ['SPAM'], remove: ['INBOX'] }, { drop: true, message: t('toast.spam', { n: ids.length }) });
  },
  notSpam(ids: string[]) {
    run(ids, { add: ['INBOX'], remove: ['SPAM'] }, { drop: true, message: t('toast.notSpam') });
  },
  read(ids: string[], read: boolean) {
    run(ids, read ? { add: [], remove: ['UNREAD'] } : { add: ['UNREAD'], remove: [] }, { drop: false });
    if (!read && state.open && ids.includes(state.open.id)) closeThread();
  },
  star(ids: string[], on: boolean) {
    run(ids, on ? { add: ['STARRED'], remove: [] } : { add: [], remove: ['STARRED'] }, { drop: !on && currentFolder() === 'starred' });
  },
  important(ids: string[], on: boolean) {
    run(ids, on ? { add: ['IMPORTANT'], remove: [] } : { add: [], remove: ['IMPORTANT'] }, { drop: !on && currentFolder() === 'important' });
  },
  label(ids: string[], add: string[], remove: string[]) {
    const r = state.route as MailRoute;
    run(ids, { add, remove }, { drop: !!r.label && remove.includes(r.label), message: t('toast.labelled') });
  },
  // Inbox categories are exclusive: moving to one takes the others off.
  moveCategory(ids: string[], c: Category) {
    const add = CATEGORY_LABEL[c];
    const remove = Object.values(CATEGORY_LABEL).filter((x) => x !== add);
    const r = state.route as MailRoute;
    run(ids, { add: [add], remove }, { drop: r.category !== c, message: t('toast.moved', { name: t(`cat.${c}` as StringKey) }) });
  },
  moveTo(ids: string[], labelId: string) {
    const l = state.labels.find((x) => x.id === labelId);
    noteMove(ids, labelId);
    const r = state.route as MailRoute;
    const remove = r.label && r.label !== labelId ? [r.label, 'INBOX'] : ['INBOX'];
    run(ids, { add: [labelId], remove }, { drop: true, message: t('toast.moved', { name: l ? l.name : labelId }) });
  },
  // Piles are exclusive: moving a conversation to one pile takes it out of the other.
  async pin(p: PileId, ids: string[]) {
    if (!ids.length) return;
    haptic('light');
    const f = currentFolder();
    const r = state.route as MailRoute;
    const others = PILES.filter((x) => x !== p).map((x) => state.piles[x].labelId).filter((x): x is string => !!x);
    const known = state.piles[p].labelId ?? findPileLabel(p);
    const drop = (labelId: string) => f === 'inbox' || (!!r.label && r.label !== labelId) || f === undefined;
    const message = t(p === 'aside' ? 'toast.pin.aside' : 'toast.pin.action', { n: ids.length });
    if (known) {
      if (!state.piles[p].labelId) setPile(p, { ...state.piles[p], labelId: known });
      await run(ids, { add: [known], remove: ['INBOX', ...others] }, { drop: drop(known), message });
      loadPiles();
      return;
    }
    // First use: the pile's label doesn't exist yet. Show the move now under a stand-in label, then swap in the real one.
    const temp = `pending:${p}`;
    const snap = snapshot(ids);
    setPile(p, { ...state.piles[p], labelId: temp });
    applyLocal(ids, { add: [temp], remove: ['INBOX', ...others] }, drop(temp));
    let labelId: string;
    try {
      labelId = await ensurePileLabel(p);
    } catch (e) {
      setPile(p, { ...state.piles[p], labelId: undefined });
      return rollback(snap, e);
    }
    renameLocalLabel(temp, labelId);
    setPile(p, { ...state.piles[p], labelId });
    const { failed, error } = await applyOps(ids, { add: [labelId], remove: ['INBOX', ...others] });
    if (failed.length) rollback(snap, error, failed);
    if (failed.length < ids.length) toast(message);
    loadCounts().catch(() => undefined);
    loadPiles();
  },
  async unpin(ids: string[], toInbox: boolean) {
    const labels = pileLabelIds();
    if (!labels.length || !ids.length) return;
    haptic('light');
    const r = state.route as MailRoute;
    const back = toInbox && currentFolder() === 'inbox';
    const done = run(ids, { add: toInbox ? ['INBOX'] : [], remove: labels }, {
      drop: (!!r.label && labels.includes(r.label)) || (toInbox ? false : currentFolder() === 'inbox'),
      message: toInbox ? t('toast.backToInbox') : t('toast.asideDone')
    });
    // Back in the Inbox: show it there at once, then let the list catch up.
    if (back) {
      const tabs = getPrefs().tabs;
      const rows = ids.map((id) => rowCache.get(id)).filter((x): x is ThreadRow => !!x && belongsInList(r, x, tabs) && !state.list.rows.some((y) => y.id === x.id));
      if (rows.length) setState({ list: { ...state.list, rows: byDate([...state.list.rows, ...rows]) } });
    }
    await done;
    loadPiles();
    if (back) loadList(false, true);
  },
  async addTask(id: string) {
    const row = state.list.rows.find((r) => r.id === id);
    const subject = row?.subject || state.open?.messages[0]?.subject || '';
    try {
      await api.addTask(subject || t('list.noSubject'), config.demo ? undefined : `https://mail.google.com/mail/u/0/#all/${id}`);
      toast(t('toast.taskAdded'));
      setState({ panel: 'tasks' });
    } catch (e) {
      fail(e);
    }
  }
};

// The last conversation checked or unchecked, where a Shift-click range starts.
let selectAnchor: string | null = null;

export function toggleSelect(id: string, on?: boolean) {
  const s = new Set(state.selected);
  if (on ?? !s.has(id)) s.add(id);
  else s.delete(id);
  selectAnchor = id;
  setState({ selected: s });
}

/** A click on a row's checkbox. With Shift, every conversation from the last one clicked to this one takes this one's new state. */
export function clickSelect(id: string, range: boolean) {
  const ids = state.list.rows.map((r) => r.id);
  const a = selectAnchor ? ids.indexOf(selectAnchor) : -1;
  const b = ids.indexOf(id);
  if (!range || a < 0 || b < 0 || a === b) return toggleSelect(id);
  const on = !state.selected.has(id);
  const s = new Set(state.selected);
  for (const x of ids.slice(Math.min(a, b), Math.max(a, b) + 1)) {
    if (on) s.add(x);
    else s.delete(x);
  }
  selectAnchor = id;
  setState({ selected: s });
}

export function selectAll(on: boolean) {
  setState({ selected: on ? new Set(state.list.rows.map((r) => r.id)) : new Set() });
}

export function targetIds(): string[] {
  if (state.selected.size) return [...state.selected];
  const id = state.open?.id ?? state.focusId;
  return id ? [id] : [];
}

let composeSeq = 1;

function defaultFrom(): string {
  return (state.sendAs.find((s) => s.isDefault) ?? state.sendAs[0])?.sendAsEmail ?? state.me;
}

function signatureFor(email: string): string {
  const inner = signatureHtml(email);
  return inner ? `<br><div class="mm-signature">${inner}</div>` : '';
}

/** The signature of one send-as address, ready to go inside the compose signature block ('' when it has none). */
export function signatureHtml(email: string): string {
  const sig = state.sendAs.find((s) => s.sendAsEmail === email)?.signature;
  return sig ? signatureBlock(sig) : '';
}

/** The signature, with Gmail's "-- " separator line unless turned off in Settings. */
export function signatureBlock(sig: string): string {
  return getPrefs().signatureDash ? `-- <br>${sig}` : sig;
}

/** An address as people read it ("Léa Fontaine <lea@example.com>"), for quote and forward headers. */
function showAddress(a: Address): string {
  return a.name ? `${a.name} <${a.email}>` : a.email;
}

function quoteHtml(m: ParsedMessage): string {
  const body = m.html || textToHtml(m.text);
  const who = escapeHtml(showAddress(m.from));
  return `<div class="gmail_quote"><div>${escapeHtml(t('compose.wrote', { date: fullDate(m.date), from: '' }).replace(/,\s*$/, ''))} ${who}</div><blockquote class="gmail_quote" style="margin:0 0 0 .8ex;border-left:1px solid #ccc;padding-left:1ex">${body}</blockquote></div>`;
}

function forwardHtml(m: ParsedMessage): string {
  const rows = [
    `${t('compose.from')}: ${escapeHtml(showAddress(m.from))}`,
    `Date: ${escapeHtml(fullDate(m.date))}`,
    `${t('compose.subject')}: ${escapeHtml(m.subject)}`,
    `${t('compose.to')}: ${escapeHtml(m.to.map(showAddress).join(', '))}`,
    m.cc.length ? `${t('compose.cc')}: ${escapeHtml(m.cc.map(showAddress).join(', '))}` : ''
  ].filter(Boolean);
  return `<div class="gmail_quote"><div>${t('compose.forwarded')}<br>${rows.join('<br>')}</div><br>${m.html || textToHtml(m.text)}</div>`;
}

function makeCompose(mode: ComposeMode, msg?: ParsedMessage, preset?: Partial<ComposeState>): ComposeState {
  const me = state.me.toLowerCase();
  const own = new Set([me, ...state.sendAs.map((s) => s.sendAsEmail.toLowerCase())]);
  const from = msg ? state.sendAs.find((s) => [...msg.to, ...msg.cc].some((a) => a.email.toLowerCase() === s.sendAsEmail.toLowerCase()))?.sendAsEmail ?? defaultFrom() : defaultFrom();
  const c: ComposeState = {
    key: composeSeq++,
    mode,
    from,
    to: [],
    cc: [],
    bcc: [],
    showCc: false,
    subject: '',
    html: `<div><br></div>${signatureFor(from)}`,
    quoted: '',
    attachments: [],
    minimized: false,
    maximized: false,
    status: 'idle',
    ...preset
  };
  if (msg) {
    const fromMe = own.has(msg.from.email.toLowerCase());
    const base = stripSubjectPrefix(msg.subject);
    c.threadId = msg.threadId;
    if (mode === 'reply' || mode === 'replyAll') {
      c.to = fromMe ? msg.to : msg.replyTo.length ? msg.replyTo : [msg.from];
      if (mode === 'replyAll') {
        const seen = new Set([...own, ...c.to.map((a) => a.email.toLowerCase())]);
        const rest = [...(fromMe ? [] : msg.to), ...msg.cc].filter((a) => {
          const k = a.email.toLowerCase();
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        });
        c.cc = rest;
        c.showCc = rest.length > 0;
      }
      c.subject = /^re:/i.test(msg.subject) ? msg.subject : `Re: ${base}`;
      c.inReplyTo = msg.messageId;
      c.references = [msg.references, msg.messageId].filter(Boolean).join(' ');
      c.quoted = quoteHtml(msg);
      // Images shown in the quoted message travel with the reply, as Gmail does.
      c.attachments = carryAttachments(c.key, msg, c.quoted, false);
    } else if (mode === 'forward') {
      c.subject = `Fwd: ${base}`;
      c.quoted = forwardHtml(msg);
      c.threadId = undefined;
      c.attachments = carryAttachments(c.key, msg, c.quoted, true);
    }
  }
  // As it opens, there's nothing to lose yet: only a message someone worked on is saved as a draft.
  savedSigs.set(c.key, draftSignature(c));
  return c;
}

/** Opens a message to write. The one already open, if any, is saved as a draft. */
export function openCompose(mode: ComposeMode = 'new', msg?: ParsedMessage, preset?: Partial<ComposeState>) {
  putAway();
  setState({ compose: makeCompose(mode, msg, preset) });
}

/** Attachment downloads still running, per compose window, so Send can wait for them. */
const loads = new Map<number, Promise<void>[]>();

/**
 * The attachments of `msg` to carry into a compose window: its files (when `files`), and the inline images
 * `html` shows. They start as placeholders and download in the background.
 */
function carryAttachments(key: number, msg: ParsedMessage, html: string, files: boolean): ComposeAttachment[] {
  const picked = msg.attachments.filter((a) => (a.contentId && a.inline ? html.includes(`cid:${a.contentId}`) : files));
  const out = picked.map((a, i) => ({
    id: `m${key}-${i}`,
    filename: a.filename,
    mimeType: a.mimeType,
    base64: '',
    size: a.size,
    loading: true,
    ...(a.contentId && a.inline ? { contentId: a.contentId } : {})
  }));
  loads.set(key, picked.map(async (a, i) => {
    const id = out[i].id;
    const patchAtt = (fn: (list: ComposeAttachment[]) => ComposeAttachment[]) => {
      const cur = messageOf(key);
      if (!cur) return;
      const asSaved = savedSigs.get(key) === draftSignature(cur);
      patchMessage(key, { attachments: fn(cur.attachments) });
      // Not a change someone made: a draft isn't saved again, without a file, because that file didn't download.
      if (asSaved) savedSigs.set(key, draftSignature(messageOf(key)!));
    };
    try {
      const data = a.inlineData ?? (a.attachmentId ? await api.getAttachment(a.messageId, a.attachmentId) : '');
      const b64 = data.replace(/-/g, '+').replace(/_/g, '/');
      patchAtt((list) => list.map((x) => (x.id === id ? { ...x, base64: b64, loading: false } : x)));
    } catch (e) {
      // Leave it out rather than send an empty file, and say so.
      patchAtt((list) => list.filter((x) => x.id !== id));
      if (e instanceof AuthRequired) fail(e);
      else toast(t('compose.attachmentFailed', { name: a.filename }));
    }
  }));
  return out;
}

/** Attaches files to a message. They show at once and are read behind; Send and saving wait for them. */
export function addComposeFiles(key: number, files: File[]) {
  const c = messageOf(key);
  if (!c || !files.length) return;
  const added = files.map((f, i) => ({ id: `f${Date.now()}-${i}`, filename: f.name, mimeType: f.type || 'application/octet-stream', size: f.size, base64: '', loading: true }));
  patchMessage(key, { attachments: [...c.attachments, ...added] });
  const reading = files.map(async (f, i) => {
    const change = (fn: (a: ComposeAttachment) => ComposeAttachment[]) => {
      const cur = messageOf(key);
      if (cur) patchMessage(key, { attachments: cur.attachments.flatMap((a) => (a.id === added[i].id ? fn(a) : [a])) });
    };
    try {
      const base64 = await fileToBase64(f);
      change((a) => [{ ...a, base64, loading: false }]);
    } catch {
      change(() => []);
      toast(t('compose.fileFailed', { name: f.name }));
    }
  });
  loads.set(key, [...(loads.get(key) ?? []), ...reading]);
}

/** The drafts list, kept a minute: opening several drafts in a row needn't list them all each time. */
let draftList: { at: number; list: Promise<GDraft[]> } | undefined;

function draftsFor(threadId: string): Promise<GDraft | undefined> {
  const recent = draftList && Date.now() - draftList.at < 60_000;
  if (!recent) draftList = { at: Date.now(), list: api.listDrafts() };
  const mine = draftList!;
  return mine.list.then(
    (list) => {
      const d = list.find((x) => x.message.threadId === threadId);
      // Not in a list from a moment ago: it may be newer than the list.
      return d || !recent ? d : ((draftList = undefined), draftsFor(threadId));
    },
    (e) => {
      if (draftList === mine) draftList = undefined;
      throw e;
    }
  );
}

export async function openDraft(threadId: string, again = false): Promise<void> {
  try {
    const d = await draftsFor(threadId);
    if (!d) return go(threadHash(state.route as MailRoute, threadId));
    if (draftShown(d.id)) return;
    let full: GDraft;
    try {
      full = await api.getDraft(d.id);
    } catch (e) {
      // Sent or deleted since the list was read (on another device, say): read it again once.
      if (again || (e as { status?: number }).status !== 404) throw e;
      draftList = undefined;
      return openDraft(threadId, true);
    }
    await showDraft(d.id, full, threadId);
  } catch (e) {
    fail(e);
  }
}

/** Opens a draft by its id: the Mac app's compose window (src/macWindows.ts) gets a draft handed over from another window. */
export async function openDraftById(id: string): Promise<void> {
  try {
    const full = await api.getDraft(id);
    await showDraft(id, full, full.message.threadId ?? '');
  } catch (e) {
    fail(e);
  }
}

/** A draft already being written (or saved, or sent) isn't opened a second time over itself. */
function draftShown(id: string): boolean {
  if (state.compose && draftOf(state.compose) === id) {
    updateCompose({ minimized: false });
    return true;
  }
  return [...away.values(), ...parked].some((c) => draftOf(c) === id);
}

async function showDraft(id: string, full: GDraft, threadId: string): Promise<void> {
  const m = parseMessage(full.message);
  const thread = await api.getThread(threadId, 'metadata');
  const isReply = (thread.messages?.length ?? 1) > 1;
  if (draftShown(id)) return;
  const key = composeSeq;
  const html = m.html || textToHtml(m.text);
  openCompose('draft', undefined, {
    draftId: id,
    threadId: isReply ? threadId : undefined,
    from: m.from.email || defaultFrom(),
    to: m.to,
    cc: m.cc,
    bcc: m.bcc,
    showCc: m.cc.length + m.bcc.length > 0,
    subject: m.subject,
    html,
    inReplyTo: m.references?.trim().split(/\s+/).pop() || undefined,
    references: m.references || undefined,
    // The draft's own files and inline images, so saving it again doesn't drop them.
    attachments: carryAttachments(key, m, html, true),
    status: 'saved'
  });
}

export function updateCompose(patch: Partial<ComposeState>) {
  if (!state.compose) return;
  setState({ compose: { ...state.compose, ...patch } });
}

/** Messages no longer on screen, still being saved or sent. */
const away = new Map<number, ComposeState>();
/** Messages that couldn't be saved or sent while another was being written: each shows once there's room. */
const parked: ComposeState[] = [];

/** A message has yet to be saved or sent: this window must stay open. */
export function busyMessages(): boolean {
  return away.size > 0 || parked.length > 0;
}

function messageOf(key: number): ComposeState | undefined {
  return state.compose?.key === key ? state.compose : away.get(key) ?? parked.find((c) => c.key === key);
}

function patchMessage(key: number, patch: Partial<ComposeState>) {
  if (state.compose?.key === key) return updateCompose(patch);
  const c = away.get(key);
  if (c) away.set(key, { ...c, ...patch });
  const i = parked.findIndex((x) => x.key === key);
  if (i >= 0) parked[i] = { ...parked[i], ...patch };
}

/** Puts a message back on screen, or in line when another one is being written there. */
function bringBack(key: number) {
  const c = away.get(key);
  if (!c) return;
  away.delete(key);
  parked.push({ ...c, minimized: false, popout: false });
  showParked();
}

function showParked() {
  if (!state.compose && parked.length) setState({ compose: parked.shift() });
}

let editorFlush: { key: number; run: () => void } | undefined;

/** The compose window hands over what's typed but not in the state yet, when the message is about to leave the screen. */
export function onComposeFlush(key: number, run: () => void): () => void {
  const mine = { key, run };
  editorFlush = mine;
  return () => {
    if (editorFlush === mine) editorFlush = undefined;
  };
}

function flushCompose() {
  if (editorFlush && editorFlush.key === state.compose?.key) editorFlush.run();
}

/** Something was written that Gmail doesn't have. */
function unsaved(c: ComposeState): boolean {
  return hasContent(c) && savedSigs.get(c.key) !== draftSignature(c);
}

/** Lets go of a message that's finished with. */
function forget(key: number) {
  for (const m of [loads, savedSigs, draftIds, saves, unsure]) m.delete(key);
}

/** Takes the message off the screen at once, and saves it behind; it comes back if it couldn't be saved. */
async function putAway(): Promise<void> {
  flushCompose();
  const c = state.compose;
  if (!c) return;
  setState({ compose: undefined });
  // A save already on its way (before the last words, or for a message since emptied) still has to land.
  if (!unsaved(c) && !saves.has(c.key)) return forget(c.key);
  away.set(c.key, c);
  try {
    await save(c.key);
    away.delete(c.key);
    forget(c.key);
    refresh(true);
  } catch (e) {
    bringBack(c.key);
    if (e instanceof AuthRequired) fail(e);
    toast(t('toast.draftFailed'), { timeout: 10_000 });
  }
}

function outgoing(c: ComposeState) {
  const sa = state.sendAs.find((s) => s.sendAsEmail === c.from);
  const html = `<div dir="auto">${releaseQuotedImages(c.html)}${c.quoted ? `<br>${c.quoted}` : ''}</div>`;
  return buildMime({
    // Like Gmail: without a name set on the address, send under the account's own name.
    from: { name: sa?.displayName || state.meName || '', email: c.from },
    to: c.to,
    cc: c.cc,
    bcc: c.bcc,
    subject: c.subject,
    html,
    inReplyTo: c.inReplyTo,
    references: c.references,
    attachments: c.attachments.filter((a) => !a.loading)
  });
}

function hasContent(c: ComposeState): boolean {
  const text = c.html.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  const sig = signatureFor(c.from).replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
  return !!(c.to.length || c.cc.length || c.bcc.length || c.subject.trim() || c.attachments.some((a) => !a.contentId) || (text && text !== sig));
}

/** Each compose window's draft, kept even after the window closes (a save can finish after Send). */
const draftIds = new Map<number, string>();

/** What each compose window's draft held when it was last saved. */
const savedSigs = new Map<number, string>();

function draftSignature(c: ComposeState): string {
  return JSON.stringify([c.from, c.to, c.cc, c.bcc, c.subject, c.html, c.quoted, c.threadId, c.attachments.map((a) => [a.id, a.size])]);
}

function draftOf(c: ComposeState): string | undefined {
  return c.draftId ?? draftIds.get(c.key);
}

/** The saves of each message, one after the other: two at once would make two drafts. */
const saves = new Map<number, Promise<void>>();

/**
 * Saves a message as a Gmail draft, if it changed since the last time. `force` saves one nobody has touched yet.
 * Rejects when it couldn't be.
 */
function save(key: number, force = false): Promise<void> {
  const run = (saves.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => saveNow(key, force));
  saves.set(key, run);
  const done = () => {
    if (saves.get(key) === run) saves.delete(key);
  };
  run.then(done, done);
  return run;
}

async function saveNow(key: number, force: boolean): Promise<void> {
  // Saving now would leave out the files still downloading.
  while (messageOf(key)?.attachments.some((a) => a.loading) && loads.has(key)) {
    const waiting = loads.get(key)!;
    await Promise.all(waiting);
    if (loads.get(key) === waiting) break;
  }
  const c = messageOf(key);
  if (!c || !hasContent(c)) return;
  // Nothing changed since the last save: don't upload the whole message (and its files) again.
  const sig = draftSignature(c);
  const known = draftOf(c);
  if (savedSigs.get(key) === sig && (known || !force)) return;
  const raw = strToB64url(outgoing(c));
  patchMessage(key, { status: 'saving' });
  try {
    let d: GDraft | undefined;
    if (known)
      d = await api.updateDraft(known, raw, c.threadId).catch((e: unknown) => {
        // Deleted in Gmail in the meantime: what's written here is still worth keeping.
        if (e instanceof ApiError && e.status === 404) return undefined;
        throw e;
      });
    d ??= await api.createDraft(raw, c.threadId);
    draftIds.set(key, d.id);
    savedSigs.set(key, sig);
    draftList = undefined;
    patchMessage(key, { draftId: d.id, status: 'saved' });
  } catch (e) {
    patchMessage(key, { status: 'error' });
    throw e;
  }
}

/** Saves the message on screen as a draft. `force`: even one nobody has touched (to hand it to another window). */
export async function saveDraft(force = false): Promise<void> {
  flushCompose();
  if (!state.compose) return;
  // The window shows that it isn't saved, and the next change (or the connection coming back) tries again.
  await save(state.compose.key, force).catch((e) => e instanceof AuthRequired && fail(e));
}

export async function closeCompose() {
  const done = putAway();
  showParked();
  await done;
}

export async function discardCompose() {
  const c = state.compose;
  if (!c) return;
  setState({ compose: undefined });
  showParked();
  await saves.get(c.key)?.catch(() => undefined);
  const id = draftOf(c);
  forget(c.key);
  if (!id) return;
  try {
    await api.deleteDraft(id).catch((e: unknown) => {
      if (!(e instanceof ApiError && e.status === 404)) throw e;
    });
    draftList = undefined;
    toast(t('toast.draftDiscarded'));
    refresh(true);
  } catch (e) {
    fail(e);
  }
}

const COMPLETE_ADDRESS = /^[^\s@<>()]+@[^\s@<>()]+\.[^\s@<>()]+$/;

/** What keeps a message from being sent, in words. */
function notReady(c: ComposeState): string | undefined {
  const all = [...c.to, ...c.cc, ...c.bcc];
  if (!all.length) return t('compose.noRecipients');
  const bad = all.find((a) => !COMPLETE_ADDRESS.test(a.email));
  if (bad) return t('compose.badRecipient', { email: bad.email });
  if (c.attachments.reduce((n, a) => n + a.size, 0) > 25 * 1024 * 1024) return t('compose.tooLarge');
  return undefined;
}

let waitingToSend = false;

export async function sendCompose() {
  flushCompose();
  let c = state.compose;
  if (!c || waitingToSend) return;
  if (c.attachments.some((a) => a.loading)) {
    // Forwarded files are still downloading: send once they're in, not without them.
    waitingToSend = true;
    const tid = toast(t('compose.waitingAttachments'), { timeout: 0, progress: true });
    try {
      await Promise.all(loads.get(c.key) ?? []);
    } finally {
      waitingToSend = false;
      dismissToast(tid);
    }
    if (state.compose?.key !== c.key) return;
    flushCompose();
    c = state.compose;
  }
  const problem = notReady(c);
  if (problem) return void toast(problem);
  away.set(c.key, c);
  setState({ compose: undefined });
  showParked();
  await deliver(c.key);
}

/** Messages sent without an answer from Google: they may have gone, so that's checked before sending them again. */
const unsure = new Map<number, string>();

const isGone = (e: unknown) => e instanceof ApiError && e.status === 404;

/** Whether a draft is gone from Gmail, which is what happens to it once sent. Undefined when Gmail can't be asked. */
function draftGone(id: string): Promise<boolean | undefined> {
  return api.getDraft(id).then(
    () => false,
    (e) => (isGone(e) ? true : undefined)
  );
}

/**
 * Sends a message as the draft it's saved as. A send whose answer never came can't be repeated blindly, or it
 * may arrive twice; its draft tells: Gmail removes it once sent.
 */
async function sendAsDraft(key: number): Promise<GMessage | undefined> {
  const maybe = unsure.get(key);
  const before = messageOf(key)!;
  if (maybe && maybe === draftSignature(before) && (await draftGone(draftOf(before) ?? ''))) return undefined;
  for (let again = false; ; again = true) {
    await save(key, true);
    const c = messageOf(key)!;
    const id = draftOf(c)!;
    try {
      return await api.sendDraft(id);
    } catch (e) {
      // Deleted in Gmail since it was last saved: save it anew, and send that.
      if (isGone(e) && !again) {
        savedSigs.delete(key);
        continue;
      }
      const lost = e instanceof NetworkError || (e instanceof ApiError && e.status >= 500);
      if (!lost) throw e;
      unsure.set(key, draftSignature(c));
      for (const wait of [0, 1500]) {
        if (wait) await new Promise((r) => setTimeout(r, wait));
        if (await draftGone(id)) return undefined;
      }
      throw e;
    }
  }
}

/** Sends a message that has left the screen, after the time to undo it. It comes back if it can't be sent. */
async function deliver(key: number): Promise<void> {
  let cancelled = false;
  const delay = Math.max(0, getPrefs().undoSeconds) * 1000;
  if (delay) {
    // Kept as a draft meanwhile, in case the page is closed before the time is up.
    save(key, true).catch(() => undefined);
    let undoable = true;
    const tid = toast(t('toast.sending'), {
      timeout: 0,
      progress: true,
      action: {
        label: t('toast.undo'),
        run: () => {
          if (cancelled || !undoable) return;
          cancelled = true;
          dismissToast(tid);
          bringBack(key);
          if (state.compose?.key !== key) toast(t('toast.sendUndone'));
        }
      }
    });
    await new Promise((r) => setTimeout(r, delay));
    undoable = false;
    dismissToast(tid);
    if (cancelled) return;
  }
  const sendingId = toast(t('toast.sending'), { timeout: 0, progress: true });
  try {
    const sent = await sendAsDraft(key);
    const c = away.get(key);
    away.delete(key);
    forget(key);
    draftList = undefined;
    haptic('success');
    const r = state.route;
    toast(t('toast.sent'), {
      action: sent?.threadId && r.view === 'mail' ? { label: t('toast.view'), run: () => go(threadHash({ view: 'mail', folder: 'sent', category: 'primary' }, sent.threadId)) } : undefined
    });
    refresh(true);
    if (state.open && c?.threadId === state.open.id) openThread(state.open.id, true);
  } catch (e) {
    const c = away.get(key);
    const kept = !!c && !!draftOf(c) && savedSigs.get(key) === draftSignature(c);
    bringBack(key);
    if (e instanceof AuthRequired) fail(e);
    haptic('warning');
    toast(t(kept ? 'toast.sendFailed' : 'toast.sendFailedOpen'), { timeout: 10_000 });
  } finally {
    dismissToast(sendingId);
  }
}

/** Closing the page now would lose something that was written. */
function losing(): boolean {
  flushCompose();
  return busyMessages() || (!!state.compose && unsaved(state.compose));
}

if (typeof window !== 'undefined' && !config.demo) {
  if (!isNative)
    window.addEventListener('beforeunload', (e) => {
      if (losing()) e.preventDefault();
    });
  // Phones may end a page in the background without a word.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && state.compose) saveDraft();
  });
}

/** A person's display name; your own addresses use their send-as name or your Google account name. */
export function personName(a: Address): string {
  if (a.name) return a.name;
  const e = a.email.toLowerCase();
  const own = state.sendAs.find((x) => x.sendAsEmail.toLowerCase() === e);
  if (own || e === state.me.toLowerCase()) return own?.displayName || state.meName || displayName(a);
  return displayName(a);
}

export function senderName(a: Address) {
  return a.email.toLowerCase() === state.me.toLowerCase() ? t('list.me') : displayName(a);
}

function quickHtml(text: string): string {
  return text
    .split(/\r?\n/)
    .map((l) => `<div>${l.trim() ? escapeHtml(l) : '<br>'}</div>`)
    .join('');
}

/** People a reply-all would also reach, besides the one Reply goes to (never yourself). */
export function replyAllExtras(msg: ParsedMessage): Address[] {
  const own = new Set([state.me.toLowerCase(), ...state.sendAs.map((s) => s.sendAsEmail.toLowerCase())]);
  const fromMe = own.has(msg.from.email.toLowerCase());
  const main = fromMe ? msg.to : msg.replyTo.length ? msg.replyTo : [msg.from];
  const seen = new Set([...own, ...main.map((a) => a.email.toLowerCase())]);
  return [...(fromMe ? [] : msg.to), ...msg.cc].filter((a) => {
    const k = a.email.toLowerCase();
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Reply or Reply all, following the setting; plain Reply when there's nobody else to include. */
export function defaultReplyMode(msg: ParsedMessage): 'reply' | 'replyAll' {
  return getPrefs().replyDefault === 'replyAll' && replyAllExtras(msg).length ? 'replyAll' : 'reply';
}

/** Sends a reply typed under a conversation, leaving any message being written as it is. */
export async function quickReply(msg: ParsedMessage, text: string): Promise<void> {
  const c = makeCompose(defaultReplyMode(msg), msg);
  c.html = `${quickHtml(text)}${signatureFor(c.from)}`;
  away.set(c.key, c);
  await Promise.all(loads.get(c.key) ?? []);
  const problem = notReady(messageOf(c.key)!);
  if (problem) {
    bringBack(c.key);
    return void toast(problem);
  }
  await deliver(c.key);
}

export function expandQuickReply(msg: ParsedMessage, text: string): void {
  openCompose(defaultReplyMode(msg), msg);
  const c = state.compose;
  if (c) updateCompose({ html: `${quickHtml(text)}<div><br></div>${signatureFor(c.from)}` });
}

let updateTimer: ReturnType<typeof setInterval> | undefined;
let preparingTimer: ReturnType<typeof setTimeout> | undefined;

/** Checks for a newer release shortly after start, then every 6 hours while Maillo stays open. */
function watchForUpdates() {
  if (config.demo || updateTimer) return;
  const run = () => checkForUpdate().then(applyUpdateCheck);
  setTimeout(run, 8000);
  updateTimer = setInterval(run, 6 * 3600_000);
}

export function applyUpdateCheck(r: Awaited<ReturnType<typeof checkForUpdate>>) {
  clearTimeout(preparingTimer);
  if (!r.ok) return;
  // Announced once its zip is there to install.
  const preparing = !!r.available && !!r.preparing;
  if (preparing) preparingTimer = setTimeout(() => checkForUpdate().then(applyUpdateCheck), PREPARING_RECHECK);
  setState({ update: r.available && r.latest && !preparing ? { version: r.latest, url: r.url ?? '', canInstall: !!r.canInstall } : undefined });
}
