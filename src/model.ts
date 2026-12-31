import { header, parseAddress, displayName, decodeEntities, repairMojibake, type Address } from './gmail/mime';
import type { GLabel, GThread, ListThreadsParams } from './gmail/types';
import { t, locale, type StringKey } from './i18n';
import type { Category, Folder, MailRoute, SmartView } from './route';

export interface ThreadRow {
  id: string;
  historyId?: string;
  subject: string;
  snippet: string;
  senders: { name: string; unread: boolean; me: boolean }[];
  firstFrom: Address;
  lastFrom: Address;
  recipients: Address[];
  count: number;
  date: Date;
  unread: boolean;
  starred: boolean;
  important: boolean;
  hasDraft: boolean;
  attachment: boolean;
  labelIds: string[];
  lastFromMe: boolean;
  /** Which unbroken stretch of Gmail's change log this was read in (store.ts, `epoch`). */
  epoch?: number;
}

export const SYSTEM_LABELS = new Set([
  'INBOX', 'SPAM', 'TRASH', 'UNREAD', 'STARRED', 'IMPORTANT', 'SENT', 'DRAFT', 'CHAT',
  'CATEGORY_PERSONAL', 'CATEGORY_SOCIAL', 'CATEGORY_PROMOTIONS', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'
]);

export const CATEGORY_LABEL: Record<Category, string> = {
  primary: 'CATEGORY_PERSONAL',
  promotions: 'CATEGORY_PROMOTIONS',
  social: 'CATEGORY_SOCIAL',
  updates: 'CATEGORY_UPDATES',
  forums: 'CATEGORY_FORUMS'
};

const FOLDER_QUERY: Record<Folder, ListThreadsParams> = {
  // The INBOX label rather than Gmail's search: the search can keep listing a conversation that has left the
  // Inbox (a sent message with only SENT on it came back as "in:inbox").
  inbox: { labelIds: ['INBOX'] },
  starred: { q: 'is:starred' },
  snoozed: { q: 'in:snoozed' },
  important: { q: 'is:important' },
  sent: { q: 'in:sent' },
  scheduled: { q: 'in:scheduled' },
  drafts: { q: 'in:drafts' },
  all: {},
  spam: { labelIds: ['SPAM'], includeSpamTrash: true },
  trash: { labelIds: ['TRASH'], includeSpamTrash: true }
};

/** Sender addresses that are almost always machines. */
const AUTOMATED = /^(no-?reply|do-?not-?reply|notifications?|notify|mailer-daemon|postmaster|bounces?|alerts?|news(letter)?|digest|billing|invoices?|receipts?|orders?|shipping|rewards|marketing|promo|offers?|deals|updates?|info|hello|team|support|accounts?|security|calendar-notification)[+.@-]/i;
const AUTO_CATEGORIES = ['CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL', 'CATEGORY_UPDATES', 'CATEGORY_FORUMS'];

/** A conversation whose last message came from a person rather than a newsletter, a shop or a service. */
export function fromPerson(row: ThreadRow): boolean {
  return !row.lastFromMe && !row.labelIds.some((l) => AUTO_CATEGORIES.includes(l)) && !AUTOMATED.test(row.lastFrom.email);
}

/** How long a question you sent waits before "Waiting on others" lists it. */
const WAIT_MS = 2 * 24 * 3600_000;

/**
 * The Views: Needs reply (Inbox conversations where a person wrote last), From people (every Inbox conversation
 * from a person, answered or not) and Waiting on others (questions you sent, unanswered for two days).
 * Gmail's search can't tell who wrote last, so Maillo lists the Inbox (or recent Sent mail) and keeps these.
 */
const SMART_QUERY: Record<SmartView, ListThreadsParams> = {
  reply: { labelIds: ['INBOX'] },
  people: { labelIds: ['INBOX'] },
  waiting: { q: 'in:sent newer_than:60d' }
};

function inSmartView(v: SmartView, row: ThreadRow): boolean {
  if (row.labelIds.includes('TRASH') || row.labelIds.includes('SPAM')) return false;
  if (v === 'waiting') return row.lastFromMe && row.snippet.includes('?') && Date.now() - row.date.getTime() > WAIT_MS;
  if (!row.labelIds.includes('INBOX')) return false;
  if (v === 'reply') return fromPerson(row) && !row.hasDraft;
  // From people: the conversation started with, or last heard from, a person.
  return fromPerson(row) || (row.lastFromMe && !AUTOMATED.test(row.firstFrom.email) && !row.labelIds.some((l) => AUTO_CATEGORIES.includes(l)));
}

/**
 * Whether a conversation is in a list, going by its labels alone. Undefined when only Gmail can say (searches,
 * snoozed and scheduled mail).
 */
export function inList(r: MailRoute, row: ThreadRow, tabs: boolean): boolean | undefined {
  if (r.smart) return inSmartView(r.smart, row);
  if (r.q !== undefined) return undefined;
  const has = (l: string) => row.labelIds.includes(l);
  const f = r.label ? undefined : r.folder ?? 'inbox';
  if (f === 'trash') return has('TRASH');
  if (f === 'spam') return has('SPAM') && !has('TRASH');
  if (has('TRASH') || (has('SPAM') && !has('INBOX'))) return false;
  if (r.label) return has(r.label);
  switch (f) {
    case 'inbox':
      return has('INBOX') && (!tabs || has(CATEGORY_LABEL[r.category]));
    case 'starred':
      return has('STARRED');
    case 'important':
      return has('IMPORTANT');
    case 'sent':
      return has('SENT');
    case 'drafts':
      return has('DRAFT');
    case 'all':
      return true;
  }
  return undefined;
}

/**
 * Whether a listed conversation still belongs in the list being shown. Gmail's lists can be out of step with
 * the labels themselves, so one that has clearly left (archived, moved, deleted) is taken out. Where labels
 * don't settle it, the list is right: Trash also lists conversations with only some messages in it, a search
 * can ask for the trash, and mail Gmail never sorted is in Primary without its label.
 */
export function belongsInList(r: MailRoute, row: ThreadRow, tabs = false): boolean {
  if (r.folder === 'trash' && !r.label && !r.smart) return true;
  if (r.q !== undefined) return /\b(in:(trash|spam|anywhere)|(is|label):(trash|spam))\b/i.test(r.q) || !(row.labelIds.includes('TRASH') || row.labelIds.includes('SPAM'));
  const sorted = row.labelIds.some((l) => l.startsWith('CATEGORY_'));
  return inList(r, row, tabs && (sorted || r.category !== 'primary')) !== false;
}

/** The iOS app's list filter (the list's native bar): every conversation, or only the unread or starred ones. */
export type ListFilter = 'all' | 'unread' | 'starred';

export function listParams(r: MailRoute, tabs: boolean, filter: ListFilter = 'all'): ListThreadsParams {
  return narrow(baseParams(r, tabs), filter);
}

function baseParams(r: MailRoute, tabs: boolean): ListThreadsParams {
  if (r.smart) return SMART_QUERY[r.smart];
  if (r.q !== undefined) return { q: r.q };
  if (r.label) return { labelIds: [r.label] };
  const f = r.folder ?? 'inbox';
  // Labels rather than a search: searches can lag behind new mail and skip conversations.
  if (f === 'inbox' && tabs) return { labelIds: ['INBOX', CATEGORY_LABEL[r.category]] };
  return { ...FOLDER_QUERY[f] };
}

/** Adds the filter: as one more label when the list is by labels (Gmail lists what has all of them), else to the search. */
function narrow(p: ListThreadsParams, filter: ListFilter): ListThreadsParams {
  if (filter === 'all') return p;
  const label = filter === 'unread' ? 'UNREAD' : 'STARRED';
  if (p.labelIds?.length && p.q === undefined) return { ...p, labelIds: [...p.labelIds, label] };
  return { ...p, q: `${p.q ?? ''} is:${filter}`.trim() };
}

/**
 * A conversation's labels, from its messages. Trashed messages only count while nothing else is left:
 * a new reply to a trashed conversation brings it back to the inbox, and there it should act like any
 * inbox conversation (Trash button, unread dot) rather than like one sitting in the trash.
 */
export function threadLabels(msgs: { labelIds?: string[] }[]): string[] {
  const kept = msgs.filter((m) => !m.labelIds?.includes('TRASH'));
  const from = kept.some((m) => !m.labelIds?.includes('DRAFT')) ? kept : msgs;
  return [...new Set(from.flatMap((m) => m.labelIds ?? []))];
}

export function rowFromThread(th: GThread, me: string): ThreadRow {
  const msgs = th.messages ?? [];
  const visible = msgs.filter((m) => !m.labelIds?.includes('DRAFT'));
  const base = visible.length ? visible : msgs;
  const first = base[0];
  const last = base[base.length - 1] ?? first;
  const labels = new Set(threadLabels(msgs));
  const meLc = me.toLowerCase();
  const seen = new Map<string, { name: string; unread: boolean; me: boolean }>();
  for (const m of base) {
    const a = parseAddress(header(m.payload?.headers, 'From'));
    const isMe = a.email.toLowerCase() === meLc;
    const key = a.email.toLowerCase();
    const unread = !!m.labelIds?.includes('UNREAD');
    const prev = seen.get(key);
    if (prev) {
      prev.unread ||= unread;
      seen.delete(key);
      seen.set(key, prev);
    } else seen.set(key, { name: isMe ? t('list.me') : displayName(a), unread, me: isMe });
  }
  const lastFrom = parseAddress(header(last?.payload?.headers, 'From'));
  const ct = msgs.map((m) => header(m.payload?.headers, 'Content-Type').toLowerCase());
  return {
    id: th.id,
    historyId: th.historyId,
    subject: repairMojibake(header(first?.payload?.headers, 'Subject')),
    snippet: repairMojibake(decodeEntities(last?.snippet ?? th.snippet ?? '')),
    senders: [...seen.values()],
    firstFrom: parseAddress(header(first?.payload?.headers, 'From')),
    lastFrom,
    recipients: [header(last?.payload?.headers, 'To')].join(',').split(',').filter(Boolean).map(parseAddress),
    count: base.length,
    date: new Date(Number(last?.internalDate ?? Date.now())),
    unread: labels.has('UNREAD'),
    starred: labels.has('STARRED'),
    important: labels.has('IMPORTANT'),
    hasDraft: labels.has('DRAFT'),
    attachment: ct.some((c) => c.startsWith('multipart/mixed')),
    labelIds: [...labels],
    lastFromMe: lastFrom.email.toLowerCase() === meLc
  };
}

export function nudgeDays(r: ThreadRow, folder?: Folder): number {
  if (folder !== 'inbox' || r.unread || r.lastFromMe || !r.important) return 0;
  const days = Math.floor((Date.now() - r.date.getTime()) / 86_400_000);
  return days >= 2 && days <= 14 ? days : 0;
}

// Building a date formatter is slow next to using one, and every row's date is formatted on each render.
const formatters = new Map<string, Intl.DateTimeFormat>();

function fmt(kind: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const loc = locale();
  const key = `${loc}|${kind}`;
  let f = formatters.get(key);
  if (!f) formatters.set(key, (f = new Intl.DateTimeFormat(loc, options)));
  return f;
}

let rtfCache: { loc: string; f: Intl.RelativeTimeFormat } | undefined;

export function listDate(d: Date): string {
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return fmt('time', { hour: 'numeric', minute: '2-digit' }).format(d);
  if (d.getFullYear() === now.getFullYear()) return fmt('day', { month: 'short', day: 'numeric' }).format(d);
  return fmt('dayYear', { year: 'numeric', month: 'short', day: 'numeric' }).format(d);
}

/** The first day of the week for the current locale: 0 Sunday … 6 Saturday (Monday where the browser can't say). */
function weekStart(): number {
  try {
    const l = new Intl.Locale(locale()) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    const first = (l.getWeekInfo?.() ?? l.weekInfo)?.firstDay;
    if (first) return first % 7;
  } catch {
    // Older browsers: no week info.
  }
  return 1;
}

const upperFirst = (s: string) => s.charAt(0).toLocaleUpperCase(locale()) + s.slice(1);

/**
 * Which date heading a conversation goes under in the list: Today, Yesterday, Earlier this week, Last week,
 * Earlier this month, then the month ("November"), with the year once it's not this year.
 */
export function dayGroup(d: Date, now = new Date()): { key: string; label: string } {
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const today = day(now);
  const that = day(d);
  const back = Math.round((today - that) / 86_400_000);
  if (back <= 0) return { key: 'today', label: t('list.day.today') };
  if (back === 1) return { key: 'yesterday', label: t('list.day.yesterday') };
  const sinceWeekStart = (now.getDay() - weekStart() + 7) % 7;
  if (back <= sinceWeekStart) return { key: 'week', label: t('list.day.week') };
  if (back <= sinceWeekStart + 7) return { key: 'lastweek', label: t('list.day.lastWeek') };
  if (d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth()) return { key: 'month', label: t('list.day.month') };
  if (d.getFullYear() === now.getFullYear()) return { key: `m${d.getMonth()}`, label: upperFirst(fmt('monthName', { month: 'long' }).format(d)) };
  return { key: `y${d.getFullYear()}m${d.getMonth()}`, label: upperFirst(fmt('monthYear', { month: 'long', year: 'numeric' }).format(d)) };
}

export function fullDate(d: Date): string {
  const loc = locale();
  const ago = Date.now() - d.getTime();
  const thisYear = d.getFullYear() === new Date().getFullYear();
  const base = fmt(thisYear ? 'full' : 'fullYear', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', year: thisYear ? undefined : 'numeric' }).format(d);
  if (ago < 86_400_000 && ago >= 0) {
    if (rtfCache?.loc !== loc) rtfCache = { loc, f: new Intl.RelativeTimeFormat(loc, { numeric: 'auto' }) };
    const rtf = rtfCache.f;
    const mins = Math.round(ago / 60_000);
    const rel = mins < 60 ? rtf.format(-mins, 'minute') : rtf.format(-Math.round(mins / 60), 'hour');
    return `${base} (${rel})`;
  }
  return base;
}

export function sizeLabel(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

const AVATARS = ['#9CC4EC', '#93DCC2', '#93A6C0', '#F1B3C2', '#FFBE7A', '#A6C49A', '#AE9FE6', '#CBC2F0', '#F2D98A', '#EE8F78', '#C79BDD', '#93DCC2'];

export function avatarColor(seed: string): string {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return AVATARS[h % AVATARS.length];
}

export function initials(a: Address): string {
  const n = (a.name || a.email).replace(/["']/g, '').trim();
  const words = n.split(/[\s._-]+/).filter(Boolean);
  const s = words.length >= 2 ? words[0][0] + words[words.length - 1][0] : n.slice(0, 2);
  return s.toUpperCase();
}

export function folderName(f: Folder): string {
  return t(`nav.${f}` as StringKey);
}

export function labelDisplayName(l: GLabel): string {
  return l.name.split('/').pop() ?? l.name;
}

const LABEL_FALLBACK = ['#3D7BE8', '#EC5A3C', '#14A3A1', '#7350E0', '#F07F1E', '#2E9E62', '#A548C9', '#C2833E'];

/** Gmail's label palette is often pastel; push saturation up and lightness into a mid range so labels read clearly. */
function vivid(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  const d = max - min;
  if (d > 0) {
    s = d / (1 - Math.abs(2 * l - 1));
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  // Greys stay grey; colours get at least 62% saturation and 42–56% lightness.
  const s2 = s < 0.08 ? s : Math.max(s, 0.62);
  const l2 = Math.min(0.56, Math.max(0.42, l));
  const c = (1 - Math.abs(2 * l2 - 1)) * s2;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const o = l2 - c / 2;
  const [r2, g2, b2] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + [r2, g2, b2].map((v) => Math.round((v + o) * 255).toString(16).padStart(2, '0')).join('');
}

const vividCache = new Map<string, string>();

export function labelColor(l: GLabel): string {
  const base = l.color?.backgroundColor || LABEL_FALLBACK[Math.abs([...l.id].reduce((a, c) => a * 7 + c.charCodeAt(0), 3)) % LABEL_FALLBACK.length];
  let v = vividCache.get(base);
  if (!v) vividCache.set(base, (v = vivid(base)));
  return v;
}

export function stripSubjectPrefix(s: string): string {
  return s.replace(/^\s*((re|fwd?|tr|réf|ré)\s*:\s*)+/i, '');
}
