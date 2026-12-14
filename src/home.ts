import { aiEnabled, AiError, aiErrorText } from './ai';
import { config } from './config';
import { AuthRequired } from './gmail/api';
import type { HomeFile, HomeTriage } from './gmail/types';
import { htmlToText, parseMessage } from './gmail/mime';
import { lang, t, type StringKey } from './i18n';
import { nudgeDays, type ThreadRow } from './model';
import { findCode, mentionsCode, type FoundCode } from './otp';
import { getPrefs } from './prefs';
import type { Folder } from './route';
import { api, fetchRows, getState, toast } from './store';

// Home: what came in since the last visit. Everything here is worked out from Gmail's own data (labels,
// senders, dates) without AI. The one AI call (catchUp) is optional, runs only when asked or when the user
// chose to have it written on opening, and never reads the same conversation twice: what it said about each
// one is kept per conversation (here and, with Drive, on every device).

const DAY = 86_400_000;
const LOCAL_KEY = 'maillo.home';
/** Away at least this long, and coming back counts as a new visit. */
const NEW_VISIT = 30 * 60_000;
/** The furthest back "since your last visit" goes. */
const MAX_BACK = 7 * DAY;
/** How often the shared copy in Drive is written while Maillo is in use. */
const PUSH_EVERY = 10 * 60_000;
/** At most this many conversations from people are read by the AI in one call. */
const AI_MAX = 15;
const KEEP_TRIAGE = 200;

/** Drive's app folder is only there when a feature that needs it is on. */
const driveOn = () => config.demo || config.features.syncSettings || config.features.stickies || config.features.snippets || config.features.notes;

const blank = (): HomeFile => ({ version: 1, seen: 0, triage: {} });

function readLocal(): HomeFile {
  try {
    const f = JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null') as HomeFile | null;
    return f && f.version === 1 ? { ...blank(), ...f, triage: f.triage ?? {} } : blank();
  } catch {
    return blank();
  }
}

let file = readLocal();
let since = 0;
let started = false;
let hiddenAt = 0;
let lastPush = 0;
let dirty = false;
let ready: Promise<void> = Promise.resolve();
type Why = 'visit' | 'ai' | 'nudge';
const listeners = new Set<(why: Why) => void>();

function emit(why: Why) {
  listeners.forEach((l) => l(why));
}

/** 'visit': a new visit began, so "since" moved. 'ai': the catch-up changed. 'nudge': an Inbox reminder was dismissed or brought back. */
export function onHome(fn: (why: Why) => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function saveLocal() {
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(file));
  } catch {
    /* storage full or blocked: Home still works for this session */
  }
}

/** Keeps the newest of both copies: the latest visit, every conversation's reading, the newest recap. */
function merge(a: HomeFile, b: HomeFile | null): HomeFile {
  if (!b || b.version !== 1) return a;
  const triage = { ...(b.triage ?? {}), ...a.triage };
  const keys = Object.keys(triage).sort((x, y) => triage[y].at - triage[x].at);
  const kept: Record<string, HomeTriage> = {};
  for (const k of keys.slice(0, KEEP_TRIAGE)) kept[k] = triage[k];
  const recap = !a.recap ? b.recap : !b.recap ? a.recap : a.recap.at >= b.recap.at ? a.recap : b.recap;
  // Each entry is when it was dismissed (or, negative, when that was undone): the latest change wins.
  // Older than the Sent search window, it can't matter any more.
  const dismissed = latest(a.dismissed, b.dismissed, Date.now() - 60 * DAY);
  // A reminder shows for at most 14 days after the newest message, which came before it was dismissed.
  const nudges = latest(a.nudges, b.nudges, Date.now() - 15 * DAY);
  return { version: 1, seen: Math.max(a.seen || 0, b.seen || 0), triage: kept, recap, dismissed, nudges };
}

/** Merges two maps of signed change times: the latest change to each key wins, and changes before `old` are dropped. */
function latest(a: Record<string, number> | undefined, b: Record<string, number> | undefined, old: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, at] of [...Object.entries(b ?? {}), ...Object.entries(a ?? {})]) {
    if (Math.abs(at) > old && (!(k in out) || Math.abs(at) > Math.abs(out[k]))) out[k] = at;
  }
  return out;
}

const boundary = (seen: number) => (seen ? Math.max(seen, Date.now() - MAX_BACK) : Date.now() - DAY);

async function push(force = false) {
  if (!driveOn() || !dirty || (!force && Date.now() - lastPush < PUSH_EVERY)) return;
  lastPush = Date.now();
  dirty = false;
  try {
    file = merge(file, await api.loadHome());
    saveLocal();
    await api.saveHome(file);
  } catch (e) {
    dirty = true;
    if (!(e instanceof AuthRequired)) console.warn('Home sync', e);
  }
}

/** Fetches the shared copy; a visit on another device since this one's moves "since" forward. */
async function pull(before: number, prev: number) {
  if (!driveOn()) return;
  try {
    const remote = await api.loadHome();
    if (!remote) return;
    // Another device that is open right now isn't a visit that ended: only count visits before this one began.
    const theirs = remote.seen && remote.seen < before ? remote.seen : 0;
    const nudgesBefore = JSON.stringify(file.nudges ?? {});
    file = merge({ ...file, seen: Math.max(file.seen, theirs) }, { ...remote, seen: theirs });
    saveLocal();
    // Reminders dismissed on another device: the Inbox hides them too.
    if (JSON.stringify(file.nudges ?? {}) !== nudgesBefore) emit('nudge');
    const next = boundary(Math.max(prev, theirs));
    if (next > since) since = next;
  } catch {
    /* offline or no access: this device's own last visit still works */
  }
}

function markSeen() {
  if (document.visibilityState !== 'visible') return;
  file.seen = Date.now();
  dirty = true;
  saveLocal();
  push();
}

/** Starts counting visits. Call once Maillo is signed in. */
export function startVisits() {
  if (started) return;
  started = true;
  const begin = Date.now();
  since = boundary(file.seen);
  // Wait briefly for the shared copy, so Home doesn't count mail already seen on another device.
  ready = Promise.race([pull(begin, file.seen), new Promise<void>((r) => setTimeout(r, 2500))]).then(() => {
    markSeen();
    emit('visit');
  });
  window.setInterval(markSeen, 60_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      push(true);
      return;
    }
    if (hiddenAt && Date.now() - hiddenAt >= NEW_VISIT) {
      // Back after a while: a new visit, counted from when this device was last in use.
      const back = Date.now();
      const prev = file.seen;
      since = boundary(prev);
      ready = Promise.race([pull(back, prev), new Promise<void>((r) => setTimeout(r, 2500))]).then(() => {
        markSeen();
        emit('visit');
      });
    } else markSeen();
  });
  window.addEventListener('pagehide', () => push(true));
}

export function homeSince(): number {
  return since || boundary(file.seen);
}

export const homeReady = () => ready;

// ---------- What's new ----------

export type SkimKind = 'promotions' | 'social' | 'updates' | 'forums' | 'other';
export const SKIM_KINDS: SkimKind[] = ['updates', 'promotions', 'social', 'forums', 'other'];

export interface HomeData {
  since: number;
  /** Every conversation in the Inbox with a message since the last visit. */
  fresh: ThreadRow[];
  /** Those from people (not automated mail), newest first. */
  people: ThreadRow[];
  skim: Record<SkimKind, ThreadRow[]>;
  /** Questions you sent that nobody has answered yet. */
  waiting: ThreadRow[];
  /** Verification codes that came in the last few minutes, newest first. */
  codes: HomeCode[];
}

export interface HomeCode extends FoundCode {
  row: ThreadRow;
}

/** Sender addresses that are almost always machines. */
const AUTOMATED = /^(no-?reply|do-?not-?reply|notifications?|notify|mailer-daemon|postmaster|bounces?|alerts?|news(letter)?|digest|billing|invoices?|receipts?|orders?|shipping|rewards|marketing|promo|offers?|deals|updates?|info|hello|team|support|accounts?|security|calendar-notification)[+.@-]/i;

function skimKind(r: ThreadRow): SkimKind | null {
  const l = r.labelIds;
  if (l.includes('CATEGORY_PROMOTIONS')) return 'promotions';
  if (l.includes('CATEGORY_SOCIAL')) return 'social';
  if (l.includes('CATEGORY_UPDATES')) return 'updates';
  if (l.includes('CATEGORY_FORUMS')) return 'forums';
  if (r.lastFromMe) return null;
  return AUTOMATED.test(r.lastFrom.email) ? 'other' : null;
}

const fromPerson = (r: ThreadRow) => !r.lastFromMe && !skimKind(r);

const ownAddresses = () => {
  const s = getState();
  return new Set([s.me.toLowerCase(), ...s.sendAs.map((x) => x.sendAsEmail.toLowerCase())]);
};

export async function loadHomeData(): Promise<HomeData> {
  await ready;
  const from = homeSince();
  const waitDays = getPrefs().waitDays;
  // Only what's new is needed for Home to show: "Waiting on others" and codes are extras, and a failure
  // there leaves them empty instead of holding up (or failing) the whole page.
  const extra = <T,>(p: Promise<T>, empty: T): Promise<T> =>
    p.catch((e) => {
      if (e instanceof AuthRequired) throw e;
      console.warn('Home', e);
      return empty;
    });
  const [fresh, sent, recent] = await Promise.all([
    api.listThreads({ q: `in:inbox after:${Math.floor(from / 1000)}`, maxResults: 100 }),
    waitDays > 0 ? extra(api.listThreads({ q: `in:sent newer_than:${Math.max(waitDays + 14, 21)}d`, maxResults: 25 }), { threads: [] }) : Promise.resolve({ threads: [] }),
    // Codes can skip the Inbox (filters), and are only useful for a few minutes: look everywhere, but only recently.
    extra(api.listThreads({ q: `after:${Math.floor((Date.now() - CODE_FRESH) / 1000)} -in:sent -in:drafts -in:chats`, maxResults: 10 }), { threads: [] })
  ]);
  const rows = (await fetchRows(fresh.threads ?? [])).filter((r) => r.date.getTime() >= from && r.labelIds.includes('INBOX'));
  const people = rows.filter(fromPerson).sort((a, b) => b.date.getTime() - a.date.getTime());
  const skim: HomeData['skim'] = { promotions: [], social: [], updates: [], forums: [], other: [] };
  for (const r of rows) {
    const k = skimKind(r);
    if (k) skim[k].push(r);
  }
  const own = ownAddresses();
  const cutoff = Date.now() - waitDays * DAY;
  const waiting = (await extra(fetchRows(sent.threads ?? []), []))
    .filter(
      (r) =>
        r.lastFromMe &&
        r.date.getTime() < cutoff &&
        // Only messages that asked something: a "thanks!" doesn't wait for an answer.
        r.snippet.includes('?') &&
        r.recipients.some((a) => !own.has(a.email.toLowerCase())) &&
        !r.labelIds.includes('TRASH') &&
        !((file.dismissed?.[triageKey(r)] ?? 0) > 0)
    )
    .slice(0, 5);
  const codes = await extra(fetchRows(recent.threads ?? []).then(findCodes), []);
  return { since: from, fresh: rows, people, skim, waiting, codes };
}

// ---------- Verification codes ----------

/** How long a code stays on Home after it arrives. Most expire within 10 to 15 minutes. */
export const CODE_FRESH = 20 * 60_000;
/** At most this many messages a load have their body read, when the snippet mentions a code without showing it. */
const CODE_BODIES = 3;

/** What each message held, so a message's body is read once, not on every refresh. */
const codeSeen = new Map<string, FoundCode | null>();
const codeHidden = new Set<string>();

const codeKey = (r: ThreadRow) => `${r.id}:${r.count}`;

async function findCodes(rows: ThreadRow[]): Promise<HomeCode[]> {
  const out: HomeCode[] = [];
  let bodies = 0;
  const recent = rows
    .filter((r) => !r.lastFromMe && !r.labelIds.includes('CATEGORY_PROMOTIONS') && !r.labelIds.includes('SPAM') && !r.labelIds.includes('TRASH'))
    .filter((r) => Date.now() - r.date.getTime() < CODE_FRESH)
    .sort((a, b) => b.date.getTime() - a.date.getTime());
  for (const r of recent) {
    const key = codeKey(r);
    if (codeHidden.has(key)) continue;
    // "Your code is 1234" from a person is too likely to be a door or locker code: they need a clear sign-in word.
    const loose = skimKind(r) !== null;
    let found = codeSeen.has(key) ? codeSeen.get(key)! : findCode(r.subject, r.snippet, loose);
    if (!found && !codeSeen.has(key) && bodies < CODE_BODIES && mentionsCode(r.subject, r.snippet)) {
      bodies++;
      try {
        const th = await api.getThread(r.id, 'full');
        const last = th.messages?.at(-1);
        if (last) {
          const m = parseMessage(last);
          found = findCode(m.subject, (m.text || htmlToText(m.html)).slice(0, 4000), loose);
        }
      } catch {
        /* the snippet's answer stands */
      }
    }
    codeSeen.set(key, found);
    if (found) out.push({ ...found, row: r });
  }
  return out.slice(0, 3);
}

/** Takes a code off Home (it was used, or isn't a code), for this session. */
export function hideCode(c: HomeCode) {
  codeHidden.add(codeKey(c.row));
}

/**
 * Takes a conversation off "Waiting on others" (they answered by phone, in person…), on every device.
 * A new message in it, such as a follow-up, brings it back. Returns an undo.
 */
export function dismissWaiting(r: ThreadRow): () => void {
  const key = triageKey(r);
  file.dismissed = { ...(file.dismissed ?? {}), [key]: Date.now() };
  dirty = true;
  saveLocal();
  push(true);
  return () => {
    file.dismissed = { ...(file.dismissed ?? {}), [key]: -Date.now() };
    dirty = true;
    saveLocal();
    push(true);
  };
}

// ---------- Inbox reminders ----------

const nudgeKey = (r: ThreadRow) => `${r.id}:${r.date.getTime()}`;

/** The Inbox's "Received 3 days ago. Reply?" reminder was dismissed for this conversation, on any device. */
export function nudgeDismissed(r: ThreadRow): boolean {
  return (file.nudges?.[nudgeKey(r)] ?? 0) > 0;
}

function setNudge(key: string, at: number) {
  file.nudges = { ...(file.nudges ?? {}), [key]: at };
  dirty = true;
  saveLocal();
  emit('nudge');
  push(true);
}

/**
 * Hides a conversation's reply reminder, on every device. A new message in it, once it's a few days old,
 * can bring the reminder back. Returns an undo.
 */
export function dismissNudge(r: ThreadRow): () => void {
  const key = nudgeKey(r);
  setNudge(key, Date.now());
  return () => setNudge(key, -Date.now());
}

/** Days since an Inbox conversation's newest message, when it shows a reply reminder; otherwise 0. */
export function rowNudge(r: ThreadRow, folder?: Folder): number {
  const n = nudgeDays(r, folder);
  return n > 0 && !nudgeDismissed(r) ? n : 0;
}

/** Dismisses a reply reminder from the list, with Undo. */
export function dismissNudgeUndo(r: ThreadRow) {
  const undo = dismissNudge(r);
  toast(t('list.nudgeDismissed'), { action: { label: t('toast.undo'), run: undo } });
}

// ---------- The AI catch-up ----------

export const triageKey = (r: ThreadRow) => `${r.id}:${r.count}:${r.date.getTime()}`;

export function triageOf(r: ThreadRow): HomeTriage | undefined {
  return file.triage[triageKey(r)];
}

export interface CatchUpState {
  status: 'idle' | 'loading' | 'error';
  error?: string;
}

let catchState: CatchUpState = { status: 'idle' };

export function catchUpState(): CatchUpState {
  return catchState;
}

function setCatch(s: CatchUpState) {
  catchState = s;
  emit('ai');
}

/** Conversations the AI looks at: the newest from people. */
const candidates = (d: HomeData) => d.people.slice(0, AI_MAX);

/** People's conversations the AI hasn't read yet. */
export function unreadByAi(d: HomeData): number {
  return candidates(d).filter((r) => !triageOf(r)).length;
}

/** The recap to show, when one covers what's on Home now (or covered more, before some of it was dealt with). */
export function currentRecap(d: HomeData): { text: string; at: number } | null {
  const r = file.recap;
  if (!r || r.lang !== lang) return null;
  const keys = new Set(r.keys);
  return candidates(d).every((x) => keys.has(triageKey(x))) ? { text: r.text, at: r.at } : null;
}

export const homeAiOn = () => aiEnabled() || config.demo;

const skimLabel = (k: SkimKind, n: number) => t(`home.skim.${k}` as StringKey, { n });

/**
 * Writes the catch-up, reading only what's new. With nothing from people there is nothing worth a call.
 * `force` rewrites the recap even when the current one still covers everything.
 */
export async function runCatchUp(d: HomeData, force = false): Promise<void> {
  if (!homeAiOn() || catchState.status === 'loading') return;
  const list = candidates(d);
  if (!list.length) return;
  if (!force && currentRecap(d) && !unreadByAi(d)) return;
  setCatch({ status: 'loading' });
  try {
    const s = getState();
    const { catchUp } = await import('./aiTasks');
    const now = Date.now();
    const res = await catchUp({
      owner: { name: s.meName ?? '', email: s.me },
      mail: list.map((r) => {
        const k = triageOf(r);
        return { id: r.id, from: r.lastFrom, subject: r.subject, snippet: r.snippet, date: r.date, known: k ? { kind: k.kind, ask: k.ask } : undefined };
      }),
      others: SKIM_KINDS.filter((k) => d.skim[k].length).map((k) => ({ label: skimLabel(k, d.skim[k].length), n: d.skim[k].length })),
      waiting: d.waiting.map((r) => `${r.recipients[0]?.name || r.recipients[0]?.email || ''} — ${r.subject} (${Math.round((now - r.date.getTime()) / DAY)}d)`)
    });
    const byId = new Map(list.map((r) => [r.id, r]));
    for (const it of res.items) {
      const r = byId.get(it.id);
      if (r) file.triage[triageKey(r)] = { kind: it.kind, ask: it.ask, due: it.due, event: it.event, at: now };
    }
    file.recap = { text: res.recap, at: now, keys: list.map(triageKey), lang };
    file = merge(file, null);
    dirty = true;
    saveLocal();
    push(true);
    setCatch({ status: 'idle' });
  } catch (e) {
    setCatch({ status: 'error', error: e instanceof AiError ? aiErrorText(e.message, e.detail) : e instanceof Error ? e.message : String(e) });
  }
}

/** The recap without AI: counts only. */
export function plainRecap(d: HomeData): string {
  const parts = SKIM_KINDS.filter((k) => d.skim[k].length).map((k) => skimLabel(k, d.skim[k].length));
  if (!d.fresh.length) return t('home.plain.nothing');
  const people = d.people.length ? t('home.plain.people', { n: d.people.length }) : t('home.plain.noPeople');
  return parts.length ? `${people} ${t('home.plain.rest', { list: parts.join(', ') })}` : people;
}
