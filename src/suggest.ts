// Suggested folders for Move to: the labels this sender's other conversations carry, most used first. Worked out on
// the device from Gmail itself (one search for the sender's recent conversations, then their labels in one batch),
// with no model. Kept per sender in memory and localStorage, so the picker never waits on it after the first time,
// and taught by every move (moving a conversation counts for its sender straight away).
import { header, parseAddress } from './gmail/mime';
import { SYSTEM_LABELS, threadLabels, type ThreadRow } from './model';
import { api, getState } from './store';

interface Entry {
  /** Label id → number of the sender's conversations that carry it. */
  counts: Record<string, number>;
  /** How many of the sender's conversations were looked at. */
  total: number;
  at: number;
}

const KEY = 'maillo.moveSuggest';
const TTL = 3 * 24 * 60 * 60 * 1000;
const MAX_SENDERS = 300;
const LOOK_BACK = 25;

let cache: Record<string, Entry> | undefined;
const pending = new Map<string, Promise<Entry | undefined>>();

function load(): Record<string, Entry> {
  if (cache) return cache;
  try {
    cache = JSON.parse(localStorage.getItem(KEY) || '{}') as Record<string, Entry>;
  } catch {
    cache = {};
  }
  return cache;
}

function save() {
  const c = load();
  const keys = Object.keys(c);
  if (keys.length > MAX_SENDERS) {
    keys.sort((a, b) => c[a].at - c[b].at).slice(0, keys.length - MAX_SENDERS).forEach((k) => delete c[k]);
  }
  try {
    localStorage.setItem(KEY, JSON.stringify(c));
  } catch {
    /* full or blocked: the memory copy still works */
  }
}

function allRows(): ThreadRow[] {
  const s = getState();
  return [...s.list.rows, ...Object.values(s.piles).flatMap((p) => p.rows)];
}

/**
 * The one sender the conversations share (lower case), or '' when they come from different people or only from me.
 * A conversation's sender is the first person other than me who wrote in it.
 */
export function senderOf(ids: string[]): string {
  const s = getState();
  const me = s.me.toLowerCase();
  const rows = allRows();
  let out = '';
  for (const id of ids) {
    let from = '';
    if (s.open?.id === id && s.open.messages.length) {
      from = s.open.messages.map((m) => m.from.email.toLowerCase()).find((e) => e && e !== me) ?? '';
    } else {
      const r = rows.find((x) => x.id === id);
      if (r) from = [r.firstFrom.email, r.lastFrom.email].map((e) => e.toLowerCase()).find((e) => e && e !== me) ?? '';
    }
    if (!from || (out && out !== from)) return '';
    out = from;
  }
  return out;
}

/** The labels every one of these loaded conversations already has (no point suggesting those). */
export function sharedLabels(ids: string[]): string[] {
  const rows = allRows();
  const sets = ids.map((id) => rows.find((r) => r.id === id)?.labelIds ?? []);
  return sets.length ? sets.reduce((a, b) => a.filter((x) => b.includes(x))) : [];
}

/** Labels that can be suggested: the user's own labels, still present. */
function movable(id: string): boolean {
  if (SYSTEM_LABELS.has(id)) return false;
  const s = getState();
  // The piles (Action required, Set aside) have their own buttons.
  if (Object.values(s.piles).some((p) => p.labelId === id)) return false;
  return s.labels.some((l) => l.id === id && l.type === 'user');
}

function rank(e: Entry, exclude: string[]): string[] {
  return Object.entries(e.counts)
    .filter(([id, n]) => movable(id) && !exclude.includes(id) && (n >= 2 || n / Math.max(1, e.total) >= 0.5))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([id]) => id);
}

/** Suggestions known now, without asking Gmail (from the cache, else from the conversations already loaded). */
export function cachedSuggestions(sender: string, exclude: string[] = []): string[] {
  if (!sender) return [];
  const e = load()[sender];
  if (e) return rank(e, exclude);
  // Nothing asked yet: what the loaded lists show for this sender is better than nothing.
  const counts: Record<string, number> = {};
  const rows = allRows().filter((r) => [r.firstFrom.email, r.lastFrom.email].some((x) => x.toLowerCase() === sender));
  for (const r of rows) for (const l of r.labelIds) counts[l] = (counts[l] ?? 0) + 1;
  return rank({ counts, total: rows.length, at: 0 }, exclude);
}

async function lookUp(sender: string): Promise<Entry | undefined> {
  const list = await api.listThreads({ q: `from:${sender} -in:chats`, maxResults: LOOK_BACK });
  const ids = (list.threads ?? []).map((t) => t.id);
  const threads = ids.length ? await api.getThreads(ids) : [];
  const counts: Record<string, number> = {};
  let total = 0;
  for (const th of threads) {
    if (!th) continue;
    total++;
    // Only the labels on this sender's own messages, so a conversation that someone else's reply filed elsewhere
    // doesn't count.
    const mine = (th.messages ?? []).filter((m) => parseAddress(header(m.payload?.headers, 'From')).email.toLowerCase() === sender);
    for (const l of threadLabels(mine.length ? mine : th.messages ?? [])) counts[l] = (counts[l] ?? 0) + 1;
  }
  const e: Entry = { counts, total, at: Date.now() };
  load()[sender] = e;
  save();
  return e;
}

/** Suggestions for a sender, asking Gmail when the cache has none or is old. Never throws. */
export async function suggestFolders(sender: string, exclude: string[] = []): Promise<string[]> {
  if (!sender) return [];
  const e = load()[sender];
  if (e && Date.now() - e.at < TTL) return rank(e, exclude);
  let p = pending.get(sender);
  if (!p) {
    p = lookUp(sender).catch(() => undefined).finally(() => pending.delete(sender));
    pending.set(sender, p);
  }
  const got = await p;
  return got ? rank(got, exclude) : cachedSuggestions(sender, exclude);
}

/** Learns from a move: the conversations' sender now counts once more for that label. */
export function noteMove(ids: string[], labelId: string) {
  const sender = senderOf(ids);
  if (!sender || !movable(labelId)) return;
  const c = load();
  // A sender not looked up yet stays due for a lookup (at 0); the move counts until then.
  const e = c[sender] ?? { counts: {}, total: 0, at: 0 };
  e.counts[labelId] = (e.counts[labelId] ?? 0) + ids.length;
  e.total += ids.length;
  c[sender] = e;
  save();
}
