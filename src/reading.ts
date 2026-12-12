import { useEffect, useState } from 'preact/hooks';
import { config } from './config';
import { pool } from './gmail/api';
import { parseMessage, type ParsedMessage } from './gmail/mime';
import type { GFilter, GLabel, GThread } from './gmail/types';
import { t } from './i18n';
import { api, getState, loadLabels, toast } from './store';

// Reading: a feed of the newsletters you chose. The list of senders is kept in Gmail itself, as one
// filter per sender that adds the Reading label, so every device (web and app) sees the same list and
// new issues are labelled even while Maillo is closed. Issues stay in the Inbox as usual.

/** Past issues labelled when a sender is added, or unlabelled when one is removed. */
const BACKFILL = 100;

interface ReadingState {
  /** Filters that put a sender in Reading; null until loaded. */
  filters: GFilter[] | null;
  /** Senders being added or removed right now. */
  busy: string[];
}

let rs: ReadingState = { filters: null, busy: [] };
const listeners = new Set<() => void>();
let loading: Promise<void> | undefined;

function set(patch: Partial<ReadingState>) {
  rs = { ...rs, ...patch };
  listeners.forEach((fn) => fn());
}

export function readingLabelId(labels: GLabel[] = getState().labels): string | undefined {
  const name = config.readingLabel.toLowerCase();
  return labels.find((l) => l.type === 'user' && l.name.toLowerCase() === name)?.id;
}

const norm = (email: string) => email.trim().toLowerCase();

/** A filter made by Reading: from one sender, adding the Reading label. Filters made by hand that do the same count too. */
function readingFilter(f: GFilter, labelId: string | undefined): boolean {
  return !!labelId && !!f.criteria.from && !!f.action.addLabelIds?.includes(labelId);
}

/** The senders in Reading, as written in their filters (usually one address each). */
export function readingSenders(): string[] {
  const id = readingLabelId();
  return [...new Set((rs.filters ?? []).filter((f) => readingFilter(f, id)).map((f) => norm(f.criteria.from!)))].sort();
}

export function inReading(email: string): boolean {
  const e = norm(email);
  return readingSenders().includes(e);
}

/** Loads the list of senders once per visit (one cheap call), or again when asked. */
export function loadReading(force = false): Promise<void> {
  if (!force && (rs.filters || loading)) return loading ?? Promise.resolve();
  loading = api
    .listFilters()
    .then((filters) => set({ filters }))
    .catch(() => set({ filters: rs.filters ?? [] }))
    .finally(() => (loading = undefined));
  return loading;
}

/** Re-renders when the list of senders changes. */
export function useReading() {
  const [, bump] = useState(0);
  useEffect(() => {
    const fn = () => bump((n) => n + 1);
    listeners.add(fn);
    loadReading();
    return () => {
      listeners.delete(fn);
    };
  }, []);
  return { loaded: !!rs.filters, senders: readingSenders(), busy: rs.busy };
}

async function ensureLabel(): Promise<string> {
  const known = readingLabelId();
  if (known) return known;
  const l = await api.createLabel(config.readingLabel);
  await loadLabels();
  return l.id;
}

async function threadsFrom(email: string, labelIds?: string[]): Promise<string[]> {
  const r = await api.listThreads({ q: `from:${email}`, labelIds, maxResults: BACKFILL });
  return (r.threads ?? []).map((x) => x.id);
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Adds a sender: a Gmail filter labels their new issues, and their recent issues are labelled now. */
export async function addToReading(email: string, name?: string): Promise<void> {
  const e = norm(email);
  if (!e || rs.busy.includes(e)) return;
  set({ busy: [...rs.busy, e] });
  try {
    await loadReading();
    const labelId = await ensureLabel();
    if (!inReading(e)) {
      const f = await api.createFilter({ criteria: { from: e }, action: { addLabelIds: [labelId] } });
      set({ filters: [...(rs.filters ?? []), f] });
    }
    const ids = await threadsFrom(e);
    await pool(ids, 4, (id) => api.modifyThread(id, [labelId], []));
    loadLabels();
    toast(t('reading.added', { name: name || e }), { action: { label: t('reading.open'), run: () => (location.hash = '#/reading') } });
  } catch (er) {
    toast(t('toast.error', { msg: errText(er) }));
    loadReading(true);
  } finally {
    set({ busy: rs.busy.filter((x) => x !== e) });
  }
}

/** Removes a sender: deletes their filter and takes their past issues out of the feed (they stay in your mail). */
export async function removeFromReading(email: string, name?: string): Promise<void> {
  const e = norm(email);
  const labelId = readingLabelId();
  if (!e || !labelId || rs.busy.includes(e)) return;
  set({ busy: [...rs.busy, e] });
  try {
    const mine = (rs.filters ?? []).filter((f) => readingFilter(f, labelId) && norm(f.criteria.from!) === e);
    await Promise.all(mine.map((f) => (f.id ? api.deleteFilter(f.id) : Promise.resolve())));
    set({ filters: (rs.filters ?? []).filter((f) => !mine.includes(f)) });
    const ids = await threadsFrom(e, [labelId]);
    await pool(ids, 4, (id) => api.modifyThread(id, [], [labelId]));
    loadLabels();
    toast(t('reading.removed', { name: name || e }), { action: { label: t('toast.undo'), run: () => addToReading(e, name) } });
  } catch (er) {
    toast(t('toast.error', { msg: errText(er) }));
    loadReading(true);
  } finally {
    set({ busy: rs.busy.filter((x) => x !== e) });
  }
}

export interface Issue {
  threadId: string;
  /** The newest message from the sender in that conversation. */
  m: ParsedMessage;
  unread: boolean;
  /** Unread when the feed loaded: decides its section, so reading an issue doesn't move it. */
  isNew: boolean;
  inInbox: boolean;
}

/** Where the feed is up to: unread issues first, then the ones already read. */
export interface FeedCursor {
  stage: 'unread' | 'read' | 'done';
  token?: string;
}

export const FEED_START: FeedCursor = { stage: 'unread' };

function issueFrom(th: GThread): Issue | null {
  const msgs = (th.messages ?? []).map(parseMessage).filter((m) => !m.labelIds.includes('DRAFT') && !m.labelIds.includes('SENT'));
  const m = msgs.at(-1);
  if (!m) return null;
  const labels = new Set((th.messages ?? []).flatMap((x) => x.labelIds ?? []));
  return { threadId: th.id, m, unread: labels.has('UNREAD'), isNew: labels.has('UNREAD'), inInbox: labels.has('INBOX') };
}

/** The next few issues of the feed, optionally from one sender only. Archived issues are included. */
export async function feedPage(cursor: FeedCursor, size: number, from?: string): Promise<{ issues: Issue[]; next: FeedCursor }> {
  const labelId = readingLabelId();
  if (!labelId) return { issues: [], next: { stage: 'done' } };
  const issues: Issue[] = [];
  let { stage, token } = cursor;
  while (issues.length < size && stage !== 'done') {
    const q = [stage === 'unread' ? 'is:unread' : '-is:unread', from ? `from:${from}` : ''].filter(Boolean).join(' ');
    const r = await api.listThreads({ labelIds: [labelId], q, pageToken: token, maxResults: size - issues.length });
    const ths = await pool((r.threads ?? []).map((x) => x.id), 4, (id) => api.getThread(id, 'full'));
    issues.push(...ths.map(issueFrom).filter((x): x is Issue => !!x));
    token = r.nextPageToken;
    if (!token) {
      stage = stage === 'unread' ? 'read' : 'done';
      token = undefined;
    }
  }
  return { issues, next: { stage, token } };
}

/** Reading time at about 230 words a minute. */
export function readMinutes(m: ParsedMessage): number {
  const text = m.text || (m.html ? new DOMParser().parseFromString(m.html, 'text/html').body.textContent ?? '' : m.snippet);
  const words = text.split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 230));
}
