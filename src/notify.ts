import { playChime } from './chime';
import { config, isNative } from './config';
import { decodeEntities, displayName, header, parseAddress } from './gmail/mime';
import { AuthRequired, NetworkError, RateLimited } from './gmail/api';
import type { GThread, ListThreadsParams } from './gmail/types';
import { t } from './i18n';
import { getPrefs, onPrefs, type NotifyPrefs, type NotifyScope } from './prefs';
import { swRegistration } from './pwa';
import { go, parseHash, threadHash, type MailRoute } from './route';
import { api, checkNow, currentHistoryId, getState, onState, pollChanges } from './store';
import { pushActive } from './push';

export interface NewMail {
  id: string;
  threadId: string;
  from: string;
  subject: string;
  snippet: string;
}

const SEEN_KEY = 'maillo.notify.seen';
const INTERVAL = 60_000;

const SCOPE_QUERY: Record<Exclude<NotifyScope, 'none'>, string> = {
  all: 'in:inbox',
  primary: 'in:inbox category:primary',
  important: 'in:inbox is:important'
};

export const notifySupported = typeof window !== 'undefined' && 'Notification' in window;

export function permission(): NotificationPermission | 'unsupported' {
  return notifySupported ? Notification.permission : 'unsupported';
}

export async function askPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!notifySupported) return 'unsupported';
  if (Notification.permission !== 'default') return Notification.permission;
  return Notification.requestPermission();
}

function loadSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]') as string[]);
  } catch {
    return new Set();
  }
}

let seen = loadSeen();
// Mail that arrived before this session started is already on screen, so only newer mail notifies.
let since = Date.now();
const threadVersions = new Map<string, string>();
let timer: number | undefined;
let running = false;
let pausedNotice = false;
let checkedVersion = -1;
/** History id from which to look for newly arrived mail. */
let addedFrom: string | undefined;

function saveSeen() {
  const list = [...seen].slice(-400);
  seen = new Set(list);
  localStorage.setItem(SEEN_KEY, JSON.stringify(list));
}

function minutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

export function inQuietHours(n: NotifyPrefs, now = new Date()): boolean {
  if (!n.quiet) return false;
  const cur = now.getHours() * 60 + now.getMinutes();
  const a = minutes(n.quietFrom);
  const b = minutes(n.quietTo);
  if (a === b) return false;
  return a < b ? cur >= a && cur < b : cur >= a || cur < b;
}

function quoteAddr(v: string): string {
  return /^[\w.+@-]+$/.test(v) ? v : `"${v.replace(/"/g, '')}"`;
}

function sources(n: NotifyPrefs): ListThreadsParams[] {
  const base = 'is:unread newer_than:2d -in:chats';
  const out: ListThreadsParams[] = [];
  if (n.scope !== 'none') out.push({ q: `${base} ${SCOPE_QUERY[n.scope]}`, maxResults: 15 });
  const vips = n.vips.map((v) => v.trim().replace(/^@/, '')).filter(Boolean);
  if (vips.length) out.push({ q: `${base} -in:spam -in:trash from:(${vips.map(quoteAddr).join(' OR ')})`, maxResults: 15 });
  for (const id of n.labels) out.push({ q: base, labelIds: [id], maxResults: 15 });
  return out;
}

function newMessages(th: GThread, me: string): NewMail[] {
  const out: NewMail[] = [];
  const subject = header(th.messages?.[0]?.payload?.headers, 'Subject');
  for (const m of th.messages ?? []) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    const from = parseAddress(header(m.payload?.headers, 'From'));
    const fresh = Number(m.internalDate ?? 0) >= since - 30_000;
    if (!fresh || !m.labelIds?.includes('UNREAD') || m.labelIds.includes('DRAFT') || from.email.toLowerCase() === me.toLowerCase()) continue;
    out.push({
      id: m.id,
      threadId: th.id,
      from: displayName(from),
      subject: header(m.payload?.headers, 'Subject') || subject || t('list.noSubject'),
      snippet: decodeEntities(m.snippet ?? '')
    });
  }
  return out;
}

/** For answers that can be done without (a label deleted since, history too old): anything but a failure to ask. */
const without = <T>(v: T) => (e: unknown): T => {
  if (e instanceof NetworkError || e instanceof RateLimited || e instanceof AuthRequired) throw e;
  return v;
};

async function check() {
  const n = getPrefs().notify;
  const s = getState();
  if (running || !n.enabled || s.phase !== 'ready' || s.sessionExpired) return;
  running = true;
  const before = { version: checkedVersion, from: addedFrom };
  try {
    // Nothing changed in the mailbox: no need to look for new mail.
    const v = await pollChanges();
    if (v === checkedVersion) return;
    checkedVersion = v;
    // Most changes are mail read, archived or labelled: ask Gmail whether any mail arrived (2 quota units)
    // before listing every source (10 each) and fetching their conversations.
    const from = addedFrom;
    addedFrom = currentHistoryId();
    if (from) {
      const h = await api.history(from, ['messageAdded']).catch(without({ changed: true, historyId: undefined }));
      if (h.historyId) addedFrom = h.historyId;
      if (!h.changed) return;
    }
    const lists = await Promise.all(sources(n).map((p) => api.listThreads(p).catch(without({ threads: [] }))));
    const changed = new Map<string, string>();
    for (const l of lists) for (const x of l.threads ?? []) {
      if (threadVersions.get(x.id) !== x.historyId) changed.set(x.id, x.historyId ?? '');
    }
    const found: NewMail[] = [];
    const ids = [...changed.keys()];
    const ths = ids.length ? await api.getThreads(ids) : [];
    ths.forEach((th, i) => {
      if (!th) return;
      threadVersions.set(ids[i], changed.get(ids[i])!);
      found.push(...newMessages(th, s.me));
    });
    saveSeen();
    if (found.length) {
      checkNow();
      await announce(found);
    }
  } catch (e) {
    // Couldn't look this time: the next look starts from the same point, so no mail goes unannounced.
    checkedVersion = before.version;
    addedFrom = before.from;
    throw e;
  } finally {
    running = false;
  }
}

function openThread(threadId: string) {
  window.focus();
  if (!threadId) return;
  const r = parseHash();
  const base: MailRoute = r.view === 'mail' ? { ...r, thread: undefined } : { view: 'mail', folder: 'inbox', category: 'primary' };
  go(threadHash(base, threadId));
}

export function handleOpenFromNotification(threadId: string) {
  openThread(threadId);
}

/** A push said new mail arrived: refresh the list and notify by this page's rules, now rather than within the minute. */
export function handleNewMailPush() {
  if (getState().phase !== 'ready') return;
  checkNow();
  check().catch(() => undefined);
}

interface Popup {
  title: string;
  body: string;
  tag: string;
  threadId: string;
}

async function showPopup(p: Popup, silent: boolean) {
  const opts: NotificationOptions & { renotify?: boolean } = {
    body: p.body,
    tag: p.tag,
    renotify: true,
    silent,
    icon: './icon-192.png',
    badge: './badge-96.png',
    data: { threadId: p.threadId, url: p.threadId ? `./#/inbox/t/${encodeURIComponent(p.threadId)}` : './#/inbox' }
  };
  const reg = await Promise.race([swRegistration(), new Promise<undefined>((r) => setTimeout(() => r(undefined), 2000))]);
  if (reg) {
    await reg.showNotification(p.title, opts);
    return;
  }
  const note = new Notification(p.title, opts);
  note.onclick = () => {
    note.close();
    openThread(p.threadId);
  };
}

function popupsFor(items: NewMail[], preview: boolean): Popup[] {
  if (items.length > 3) {
    const names = [...new Set(items.map((i) => i.from))];
    return [{ title: t('notify.many', { n: items.length }), body: names.slice(0, 4).join(', ') + (names.length > 4 ? '…' : ''), tag: 'maillo-summary', threadId: '' }];
  }
  return items.map((i) => ({
    title: i.from,
    body: preview ? `${i.subject}\n${i.snippet}`.trim() : i.subject,
    tag: `thread-${i.threadId}`,
    threadId: i.threadId
  }));
}

export async function announce(items: NewMail[], opts: { test?: boolean } = {}) {
  const n = getPrefs().notify;
  if (!opts.test && inQuietHours(n)) return;
  const front = document.visibilityState === 'visible' && document.hasFocus();
  // With push on this device, the service worker already notified while Maillo was out of sight.
  if (!opts.test && pushActive() && document.visibilityState !== 'visible') return;
  const wantPopup = opts.test || !front || n.focused === 'notify';
  const wantSound = n.sound && (opts.test || !front || n.focused !== 'silent');
  const played = wantSound ? await playChime(n.chime, n.volume) : false;
  if (!wantPopup || permission() !== 'granted') return;
  // When our chime played, the system sound is turned off so the two don't overlap.
  for (const p of popupsFor(items, n.preview)) await showPopup(p, played || !n.sound).catch(() => undefined);
}

export function sendTest() {
  return announce(
    [{ id: 'test', threadId: '', from: t('notify.testFrom'), subject: t('notify.testSubject'), snippet: t('notify.testBody') }],
    { test: true }
  );
}

async function sessionPaused() {
  const n = getPrefs().notify;
  if (!n.enabled || pausedNotice || permission() !== 'granted' || document.visibilityState === 'visible') return;
  pausedNotice = true;
  await showPopup({ title: t('notify.pausedTitle'), body: t('notify.pausedBody'), tag: 'maillo-session', threadId: '' }, true).catch(() => undefined);
}

declare const __NATIVE_BUILD__: boolean;
let nativeBadge: ((n: number) => void) | undefined;
if (__NATIVE_BUILD__) import('./native').then((m) => (nativeBadge = m.nativeSetBadge)).catch(() => undefined);

type BadgeNav = Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };

let lastBadge = -1;
let badgeKey = '';

function showBadge(count: number) {
  if (count === lastBadge) return;
  lastBadge = count;
  if (isNative) {
    if (nativeBadge) nativeBadge(count);
    else lastBadge = -1;
    return;
  }
  const nav = navigator as BadgeNav;
  (count ? nav.setAppBadge?.(count) : nav.clearAppBadge?.())?.catch(() => undefined);
}

/** Unread Inbox conversations that are important, or in Primary (all of the Inbox when it has no categories). */
async function scopedUnread(scope: 'important' | 'primary'): Promise<number> {
  if (scope === 'primary') {
    const [cat] = await api.getLabels(['CATEGORY_PERSONAL']);
    if (!cat?.messagesTotal) return getState().counts.INBOX ?? 0;
  }
  const r = await api.listThreads({ labelIds: ['INBOX', 'UNREAD', scope === 'important' ? 'IMPORTANT' : 'CATEGORY_PERSONAL'], maxResults: 100 });
  const n = r.threads?.length ?? 0;
  return r.nextPageToken ? Math.max(n, r.resultSizeEstimate ?? 0) : n;
}

/** The app icon's unread count (installed web app, or the iOS app), following Settings → Notifications. */
function updateBadge() {
  if (!isNative && !(navigator as BadgeNav).setAppBadge) return;
  const s = getState();
  const n = getPrefs().notify;
  if (!n.badge || s.phase !== 'ready') return showBadge(0);
  if (n.badgeCount === 'all') return showBadge(s.counts.INBOX ?? 0);
  // Important and Primary cost a Gmail list call: count again only when the Inbox's unread count changes.
  const key = `${n.badgeCount}:${s.counts.INBOX ?? 0}`;
  if (key === badgeKey && lastBadge >= 0) return;
  badgeKey = key;
  scopedUnread(n.badgeCount).then(showBadge, () => (badgeKey = ''));
}

export function initNotifier() {
  let wasReady = false;
  let wasExpired = false;
  onState(() => {
    const s = getState();
    updateBadge();
    if (s.phase === 'ready' && !wasReady) {
      wasReady = true;
      since = Date.now();
      clearInterval(timer);
      // Timers keep running in background tabs (at most once a minute), which is all this needs.
      timer = window.setInterval(() => check().catch(() => undefined), INTERVAL);
      setTimeout(() => check().catch(() => undefined), 8000);
      if (config.demo) {
        const demo = window.setInterval(() => {
          if (!getPrefs().notify.enabled) return;
          clearInterval(demo);
          import('./gmail/demo')
            .then((m) => {
              m.deliverDemoMail();
              return check();
            })
            .catch(() => undefined);
        }, 20_000);
      }
    }
    if (s.sessionExpired && !wasExpired) sessionPaused();
    if (!s.sessionExpired && wasExpired) {
      pausedNotice = false;
      setTimeout(() => check().catch(() => undefined), 2000);
    }
    wasExpired = s.sessionExpired;
  });
  window.addEventListener('online', () => check().catch(() => undefined));
  onPrefs(updateBadge);
}
