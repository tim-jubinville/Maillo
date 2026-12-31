import { locale, t } from '../i18n';
import { config } from '../config';
import { accessExpired, dropSession, ensureToken, hasServerSession } from '../auth';
import { b64urlToBytes } from './mime';
import type {
  CalendarEvent,
  ContactCard,
  GDraft,
  GFilter,
  GLabel,
  GMessage,
  GProfile,
  GUserInfo,
  PersonHit,
  GSendAs,
  GThread,
  GThreadList,
  GVacation,
  SnippetsFile,
  StickiesFile,
  ListThreadsParams,
  MailBackend,
  NotesMap,
  SyncedSettings,
  HomeFile,
  TaskItem
} from './types';

const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
const META_HEADERS = ['From', 'To', 'Subject', 'Date', 'Content-Type'];
// A message's parts down to five levels, without their bodies: enough to list its files.
const PART = 'partId,mimeType,filename,headers,body(attachmentId,size)';
const PARTS_FIELDS = `id,threadId,labelIds,internalDate,payload(${[1, 2, 3, 4].reduce((f) => `${PART},parts(${f})`, PART)})`;

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export class AuthRequired extends Error {}

/** No answer: offline, a dropped connection, or nothing back in time. The request may or may not have gone through. */
export class NetworkError extends ApiError {
  constructor(message = t('err.network')) {
    super(0, message);
  }
}


type Query = Record<string, string | number | boolean | string[] | undefined>;

function qs(q?: Query): string {
  if (!q) return '';
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v === undefined || v === '') continue;
    if (Array.isArray(v)) v.forEach((x) => p.append(k, x));
    else p.append(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

/** Google's rate-limit answers: 429, or 403 with one of these reasons. */
function isRateLimit(status: number, reason?: string): boolean {
  return status === 429 || (status === 403 && /rateLimitExceeded|userRateLimitExceeded|quotaExceeded/i.test(reason ?? ''));
}

export class RateLimited extends ApiError {}

// Gmail charges "quota units" per call, with a per-user cap of 6,000 a minute shared by all of a person's devices
// (developers.google.com/workspace/gmail/api/reference/quota, as of May 2026; it was 15,000, and calls cost less).
// Spending is tracked here so bursts slow down instead of failing.
const UNIT_BUDGET = 5_000;
/** What nobody is waiting for stops here, so there's always room to open a message or a label. */
const BACKGROUND_BUDGET = 3_500;
/** When Google last said the quota was used up (another device or tab may be spending it too). */
let limitedAt = 0;
const spent: { at: number; units: number }[] = [];
let inFlight = 0;
const waiting: (() => void)[] = [];
/** Requests someone is waiting on (opening a conversation or a list): they skip ahead of background work. */
const urgent: (() => void)[] = [];
const MAX_IN_FLIGHT = 8;

function unitsFor(url: string, method: string, format?: unknown): number {
  if (!url.startsWith(GMAIL)) return 0;
  const path = url.slice(GMAIL.length).split('?')[0];
  // The whole message (Gmail's default) costs three times its headers.
  const full = format !== 'metadata' && format !== 'minimal';
  if (path.startsWith('/history')) return 2;
  if (path.startsWith('/labels') || path.startsWith('/settings') || path === '/profile') return method === 'GET' ? 1 : 5;
  if (/\/send$/.test(path)) return 100;
  if (/\/attachments\//.test(path)) return 20;
  if (/^\/threads\/[^/]+$/.test(path)) return full ? 120 : 40;
  if (/^\/threads\/[^/]+\/(trash|untrash)$/.test(path)) return 20;
  if (/^\/(messages|drafts)\/[^/]+$/.test(path) && method === 'GET') return full ? 60 : 20;
  if (/^\/drafts\/[^/]+$/.test(path) && method === 'PUT') return 15;
  if (/^\/(messages|drafts)$/.test(path) && method === 'GET') return 5;
  return 10;
}

async function budget(units: number) {
  if (!units) return;
  for (;;) {
    const now = Date.now();
    while (spent.length && now - spent[0].at > 60_000) spent.shift();
    const used = spent.reduce((n, x) => n + x.units, 0);
    // Told to slow down: what nobody is waiting for stands aside a little.
    const rest = units >= 10 ? limitedAt + 15_000 - now : 0;
    if (rest > 0) {
      await pause(Math.min(rest, 5_000));
      continue;
    }
    if (used + units <= BACKGROUND_BUDGET || !spent.length) break;
    await new Promise((r) => setTimeout(r, Math.min(5_000, 60_000 - (now - spent[0].at) + 50)));
  }
  spent.push({ at: Date.now(), units });
}

/** Share of the per-minute quota budget still free (0 to 1), so optional work like prefetching can hold back. */
export function quotaHeadroom(): number {
  const now = Date.now();
  if (now - limitedAt < 60_000) return 0;
  const used = spent.filter((x) => now - x.at <= 60_000).reduce((n, x) => n + x.units, 0);
  return Math.max(0, 1 - used / UNIT_BUDGET);
}

async function slot<T>(run: () => Promise<T>, priority = false): Promise<T> {
  // A slot given up goes straight to the next in line, so a newcomer can't slip in between.
  if (inFlight >= MAX_IN_FLIGHT) await new Promise<void>((r) => (priority ? urgent : waiting).push(r));
  else inFlight++;
  try {
    return await run();
  } finally {
    const next = urgent.shift() ?? waiting.shift();
    if (next) next();
    else inFlight--;
  }
}

function retryDelay(res: Response, attempt: number): number {
  const after = Number(res.headers.get('Retry-After'));
  if (after > 0) return Math.min(after, 30) * 1000;
  return Math.min(15_000, 800 * 2 ** attempt) + Math.random() * 400;
}

/** Whether doing a request twice leaves the same result as doing it once. */
function repeatable(url: string, method = 'GET'): boolean {
  if (method !== 'POST') return true;
  return url === BATCH || /\/(modify|trash|untrash)$/.test(url);
}

type Init = Omit<RequestInit, 'priority'> & { query?: Query; units?: number; urgent?: boolean; timeout?: number; raw?: boolean; /** How many times to go again after a server error (4 unless said). */ retries?: number; /** How many times to go again when Google says to slow down (4 unless said). */ patience?: number };

/**
 * How long Google may take to start answering before a request counts as stalled. The first try gives up sooner:
 * a connection gone stale while the computer slept never answers, and a new one does right away.
 */
const FIRST_TIMEOUT = 12_000;
const TIMEOUT = 30_000;
/** How long the rest of an answer may take to come in, once it has started (attachments can be large). */
const BODY_TIMEOUT = 180_000;

/** Bigger uploads get longer: at least a minute, plus the time they take on a slow connection (about 40 KB a second). */
function uploadTimeout(body: RequestInit['body']): number {
  const size = typeof body === 'string' ? body.length : body instanceof Blob ? body.size : 0;
  return 60_000 + size / 40;
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** One try: the answer and its body, or a NetworkError. */
async function attemptOnce(url: string, init: Init, token: string, again: boolean): Promise<{ res: Response; text: string }> {
  const { urgent: priority, timeout: _t, query, units: _u, raw: _r, retries: _n, patience: _p, ...fetchInit } = init;
  return slot(async () => {
    // Safari sometimes leaves a request pending forever (a stale connection after sleep or a network change), and
    // one that never ends would hold its slot, and whatever waits on it, forever. So everything has a deadline,
    // counted from when the request really starts rather than from when it joined the queue.
    const ctrl = new AbortController();
    const quick = (init.method ?? 'GET') === 'GET' || url === BATCH || /\/(modify|trash|untrash)$/.test(url);
    let timer = setTimeout(() => ctrl.abort(), init.timeout ?? (!quick ? uploadTimeout(init.body) : again ? TIMEOUT : FIRST_TIMEOUT));
    try {
      const res = await fetch(url + qs(query), {
        ...fetchInit,
        signal: ctrl.signal,
        ...(priority ? { priority: 'high' as const } : {}),
        headers: {
          Authorization: `Bearer ${token}`,
          ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}),
          ...(init.headers ?? {})
        }
      });
      clearTimeout(timer);
      timer = setTimeout(() => ctrl.abort(), BODY_TIMEOUT);
      return { res, text: res.status === 204 ? '' : await res.text() };
    } catch {
      throw new NetworkError();
    } finally {
      clearTimeout(timer);
    }
  }, priority);
}

async function request<T>(url: string, init: Init = {}): Promise<T> {
  const method = init.method ?? 'GET';
  const units = init.units ?? unitsFor(url, method, init.query?.format);
  let renewed = false;
  let drops = 0;
  let charged = false;
  for (let attempt = 0; ; ) {
    const token = await ensureToken();
    if (!token) {
      // Couldn't renew the sign-in because the connection is down: that's not a sign-in that ended.
      if (hasServerSession() && !accessExpired()) throw new NetworkError();
      throw new AuthRequired();
    }
    if (!charged) {
      charged = true;
      if (init.urgent) spent.push({ at: Date.now(), units });
      else await budget(units);
    }
    let got: { res: Response; text: string };
    try {
      got = await attemptOnce(url, init, token, drops > 0);
    } catch (e) {
      // The first request after the computer wakes or changes network often fails: go again, unless it could be
      // done twice (a send), or there's no connection at all.
      if (!repeatable(url, method) || navigator.onLine === false || drops >= 2) throw e;
      await pause(400 * 3 ** drops++);
      continue;
    }
    const { res, text } = got;
    if (res.status === 401) {
      // The token ended early (or the clock is off): renew it once from the lasting session and try again.
      dropSession(token);
      if (renewed) throw new AuthRequired();
      renewed = true;
      continue;
    }
    if (res.ok) {
      if (init.raw) return text as T;
      return (text ? JSON.parse(text) : undefined) as T;
    }
    let msg = res.statusText;
    let reason: string | undefined;
    try {
      const j = JSON.parse(text);
      msg = j?.error?.message || msg;
      reason = j?.error?.errors?.[0]?.reason || j?.error?.status;
    } catch {
      /* not JSON */
    }
    const limited = isRateLimit(res.status, reason || msg);
    if (limited) limitedAt = Date.now();
    // A server error can come after Google already did the work: retrying a send, or creating a draft or
    // label, could do it twice. Those are retried only when rate-limited (refused before anything happened).
    if ((limited || (res.status >= 500 && repeatable(url, method))) && attempt < (limited ? init.patience ?? 4 : init.retries ?? 4)) {
      await pause(retryDelay(res, attempt++));
      continue;
    }
    throw limited ? new RateLimited(res.status, msg) : new ApiError(res.status, msg);
  }
}

const BATCH = 'https://www.googleapis.com/batch/gmail/v1';
// Gmail answers "too many concurrent requests" for parts of big batches, so batches stay small and only
// two run at once; the first rows of a list come back first.
const BATCH_SIZE = 15;
const BATCH_PARALLEL = 2;

interface BatchOpts<T> {
  priority?: boolean;
  /** Called with each chunk's results as they arrive (for showing a list while the rest loads). */
  onChunk?: (got: T[]) => void;
}

/** One batch call; returns the indexes whose part failed (to try again), and whether that was for going too fast. */
async function batchOnce<T>(paths: string[], idx: number[], out: (T | undefined)[], priority?: boolean): Promise<{ failed: number[]; limited: boolean }> {
  const boundary = 'batch_maillo_' + Math.random().toString(36).slice(2);
  const body =
    idx.map((i) => `--${boundary}\r\nContent-Type: application/http\r\nContent-ID: <p${i}>\r\n\r\nGET /gmail/v1/users/me${paths[i]}\r\n`).join('\r\n') +
    `\r\n--${boundary}--`;
  const units = idx.reduce((n, i) => n + unitsFor(GMAIL + paths[i], 'GET', new URLSearchParams(paths[i].split('?')[1]).get('format')), 0);
  let raw = '';
  try {
    raw = await request<string>(BATCH, {
      method: 'POST',
      body,
      units,
      urgent: priority,
      headers: { 'Content-Type': `multipart/mixed; boundary=${boundary}` },
      // The response is multipart text, not JSON.
      raw: true
    });
  } catch (e) {
    // No connection, or told to slow down: asking for each part on its own would only make it worse.
    if (e instanceof AuthRequired || e instanceof NetworkError || e instanceof RateLimited) throw e;
    return { failed: idx, limited: false };
  }
  const parsed = parseBatch(typeof raw === 'string' ? raw : '');
  const failed: number[] = [];
  let limited = false;
  for (const i of idx) {
    const part = parsed.get(`p${i}`);
    if (part && part.status >= 200 && part.status < 300) out[i] = part.body as T;
    else if (part && part.status === 404) out[i] = undefined;
    else {
      failed.push(i);
      if (part && isRateLimit(part.status, JSON.stringify(part.body))) limited = true;
    }
  }
  return { failed, limited };
}

/** Pauses before asking again for the parts of a batch Google refused for going too fast. */
const BATCH_WAITS = [500, 2_000, 5_000, 10_000, 15_000, 20_000];

/**
 * Sends several Gmail GET requests in a few HTTP calls (Google's batch endpoint). Quota is the same,
 * but it's far faster than dozens of separate requests. Parts refused for going too fast go again together,
 * after longer and longer pauses; other failures go once more together, then one by one.
 */
async function batchGet<T>(paths: string[], opts: BatchOpts<T> = {}): Promise<(T | undefined)[]> {
  const out: (T | undefined)[] = new Array(paths.length);
  const chunks: number[][] = [];
  for (let i = 0; i < paths.length; i += BATCH_SIZE) chunks.push(paths.slice(i, i + BATCH_SIZE).map((_, j) => i + j));
  const report = (idx: number[]) => {
    const got = idx.map((i) => out[i]).filter((x): x is T => x !== undefined);
    if (got.length) opts.onChunk?.(got);
  };
  await pool(chunks, BATCH_PARALLEL, async (idx) => {
    let failed = idx;
    for (let round = 0; failed.length > 1 || (failed.length && round); round++) {
      const asked = failed;
      const r = await batchOnce<T>(paths, asked, out, opts.priority);
      failed = r.failed;
      report(asked.filter((i) => !failed.includes(i)));
      if (!failed.length) return;
      if (r.limited) {
        // "Too many concurrent requests" passes in a moment; a used-up quota takes up to a minute.
        if (round) limitedAt = Date.now();
        if (round >= BATCH_WAITS.length) throw new RateLimited(429, 'rateLimitExceeded');
      } else if (round) break;
      await pause(BATCH_WAITS[round] + Math.random() * 400);
    }
    await pool(failed, 3, async (i) => {
      try {
        out[i] = await request<T>(GMAIL + paths[i], { urgent: opts.priority, retries: 1 });
        report([i]);
      } catch (e) {
        // One Gmail can't give right now is left out, rather than failing the whole list with it.
        if (e instanceof AuthRequired || e instanceof RateLimited || e instanceof NetworkError) throw e;
      }
    });
  });
  return out;
}

/** Splits a batch response into its parts, by Content-ID. */
export function parseBatch(text: string): Map<string, { status: number; body: unknown }> {
  const out = new Map<string, { status: number; body: unknown }>();
  const m = /^--(\S+)/m.exec(text);
  if (!m) return out;
  for (const chunk of text.split(`--${m[1]}`)) {
    const id = /Content-ID:\s*<?response-([^>\s]+)>?/i.exec(chunk)?.[1];
    const st = /HTTP\/[\d.]+\s+(\d{3})/.exec(chunk);
    if (!id || !st) continue;
    const start = chunk.indexOf('{');
    let body: unknown;
    if (start >= 0) {
      try {
        body = JSON.parse(chunk.slice(start, chunk.lastIndexOf('}') + 1));
      } catch {
        body = undefined;
      }
    }
    out.set(id, { status: Number(st[1]), body });
  }
  return out;
}

const UPLOAD = 'https://gmail.googleapis.com/upload/gmail/v1/users/me';

/** Messages past a few MB don't fit in a JSON request; Google's upload endpoint takes them up to 35 MB. */
const big = (raw: string) => raw.length > 3_500_000;

/** Sends a message (raw, base64url) through the upload endpoint, as the email itself plus the request's JSON. */
function upload<T>(method: 'POST' | 'PUT', path: string, meta: unknown, raw: string, units: number): Promise<T> {
  const boundary = 'maillo_' + crypto.getRandomValues(new Uint32Array(2)).join('');
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${boundary}\r\nContent-Type: message/rfc822\r\n\r\n`,
    b64urlToBytes(raw) as BlobPart,
    `\r\n--${boundary}--`
  ]);
  return request<T>(UPLOAD + path, { method, body, units, query: { uploadType: 'multipart' }, headers: { 'Content-Type': `multipart/related; boundary=${boundary}` } });
}

const get = <T>(path: string, query?: Query) => request<T>(GMAIL + path, { query });
const post = <T>(path: string, body?: unknown) =>
  request<T>(GMAIL + path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

/** A change someone made to a conversation: ahead of any reading, and patient (over a minute) when Google is at its limit. */
const change = (id: string, what: 'modify' | 'trash' | 'untrash', body?: unknown) =>
  request<unknown>(`${GMAIL}/threads/${encodeURIComponent(id)}/${what}`, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body), urgent: true, patience: 10 });

// Google Calendar's event colours as its interface shows them (the API's own colour list is an older, paler palette).
const EVENT_COLORS: Record<string, string> = {
  '1': '#7986cb', // Lavender
  '2': '#33b679', // Sage
  '3': '#8e24aa', // Grape
  '4': '#e67c73', // Flamingo
  '5': '#f6bf26', // Banana
  '6': '#f4511e', // Tangerine
  '7': '#039be5', // Peacock
  '8': '#616161', // Graphite
  '9': '#3f51b5', // Blueberry
  '10': '#0b8043', // Basil
  '11': '#d50000' // Tomato
};
const CALENDAR_DEFAULT = '#039be5';

const DRIVE = 'https://www.googleapis.com/drive/v3/files';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const NOTES_FILE = 'maillo-notes.json';
// Notes saved before the rename to Maillo keep their original file name.
const LEGACY_NOTES_FILE = 'mailmax-notes.json';
let notesFileId: string | undefined;
const SETTINGS_FILE = 'maillo-settings.json';
const HOME_FILE = 'maillo-home.json';
let homeFileId: string | undefined;
let settingsFileId: string | undefined;
const STICKIES_FILE = 'maillo-stickies.json';
let stickiesFileId: string | undefined;
const SNIPPETS_FILE = 'maillo-snippets.json';
let snippetsFileId: string | undefined;

// Notes live in Drive's hidden per-app folder: invisible in Drive and Gmail, synced across devices.
async function findNotesFile(): Promise<string | undefined> {
  if (notesFileId) return notesFileId;
  const r = await request<{ files?: { id: string }[] }>(DRIVE, {
    query: { spaces: 'appDataFolder', q: `(name = '${NOTES_FILE}' or name = '${LEGACY_NOTES_FILE}') and trashed = false`, fields: 'files(id)', pageSize: 1 }
  });
  notesFileId = r.files?.[0]?.id;
  return notesFileId;
}

function cleanNotes(v: unknown): NotesMap {
  const raw = (v as { notes?: unknown } | null)?.notes;
  const out: NotesMap = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [id, n] of Object.entries(raw as Record<string, { text?: unknown; updated?: unknown }>)) {
    if (typeof n?.text === 'string' && n.text.trim()) out[id] = { text: n.text, updated: Number(n.updated) || 0 };
  }
  return out;
}

function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

const PEOPLE = 'https://people.googleapis.com/v1';

interface GPerson {
  emailAddresses?: { value?: string }[];
  photos?: { url?: string; default?: boolean; metadata?: { primary?: boolean } }[];
}

// Reads every page of one People API listing (capped), keeping each person's real photo.
async function collectPhotos(url: string, query: Query, key: 'connections' | 'otherContacts' | 'people', into: Record<string, string>) {
  let pageToken: string | undefined;
  for (let page = 0; page < 20; page++) {
    const r = await request<Record<string, unknown> & { nextPageToken?: string }>(url, { query: { ...query, pageSize: 1000, pageToken } });
    for (const p of (r[key] as GPerson[] | undefined) ?? []) {
      const photo = p.photos?.find((x) => !x.default && x.metadata?.primary) ?? p.photos?.find((x) => !x.default);
      if (!photo?.url || !/^https:\/\//.test(photo.url)) continue;
      for (const e of p.emailAddresses ?? []) {
        const k = e.value?.trim().toLowerCase();
        if (k && !into[k]) into[k] = photo.url;
      }
    }
    pageToken = r.nextPageToken;
    if (!pageToken) break;
  }
}

interface GSearchResult {
  results?: { person?: GPerson & { names?: { displayName?: string }[] } }[];
  people?: (GPerson & { names?: { displayName?: string }[] })[];
}

function toHits(people: (GPerson & { names?: { displayName?: string }[] })[], into: Map<string, PersonHit>) {
  for (const p of people) {
    const photo = p.photos?.find((x) => !x.default)?.url;
    for (const e of p.emailAddresses ?? []) {
      const email = e.value?.trim();
      if (!email || into.has(email.toLowerCase())) continue;
      into.set(email.toLowerCase(), { name: p.names?.[0]?.displayName ?? '', email, photo: photo && /^https:\/\//.test(photo) ? photo : undefined });
    }
  }
}

interface GFullPerson extends GPerson {
  resourceName?: string;
  names?: { displayName?: string }[];
  phoneNumbers?: { value?: string; formattedType?: string }[];
  organizations?: { name?: string; title?: string }[];
  addresses?: { formattedValue?: string }[];
  birthdays?: { date?: { year?: number; month?: number; day?: number }; text?: string }[];
  urls?: { value?: string }[];
  biographies?: { value?: string }[];
}

const CARD_FIELDS = 'names,emailAddresses,phoneNumbers,photos,organizations,addresses,birthdays,urls,biographies';
// "Other contacts" only expose these.
const OTHER_FIELDS = 'names,emailAddresses,phoneNumbers,photos';

function toCard(p: GFullPerson, source: ContactCard['source']): ContactCard {
  const photo = p.photos?.find((x) => !x.default)?.url;
  const b = p.birthdays?.find((x) => x.date?.month && x.date?.day);
  const birthday = b?.date
    ? new Date(b.date.year ?? 2000, (b.date.month ?? 1) - 1, b.date.day ?? 1).toLocaleDateString(locale(), { month: 'long', day: 'numeric', ...(b.date.year ? { year: 'numeric' } : {}) })
    : p.birthdays?.[0]?.text;
  return {
    id: p.resourceName ?? '',
    source,
    name: p.names?.[0]?.displayName ?? '',
    emails: [...new Set((p.emailAddresses ?? []).map((e) => e.value?.trim() ?? '').filter(Boolean))],
    phones: (p.phoneNumbers ?? []).filter((x) => x.value).map((x) => ({ value: x.value!, type: x.formattedType })),
    photo: photo && /^https:\/\//.test(photo) ? photo : undefined,
    org: p.organizations?.[0]?.name,
    title: p.organizations?.[0]?.title,
    addresses: (p.addresses ?? []).map((a) => a.formattedValue ?? '').filter(Boolean),
    birthday,
    urls: (p.urls ?? []).map((u) => u.value ?? '').filter((u) => /^https?:\/\//i.test(u)),
    note: p.biographies?.[0]?.value
  };
}

let peopleWarm = false;

export const gmailBackend: MailBackend = {
  demo: false,
  profile: () => get<GProfile>('/profile'),
  userInfo: () => request<GUserInfo>('https://www.googleapis.com/oauth2/v3/userinfo'),
  // Your own contacts win over the directory, which wins over "other contacts". Each source is optional:
  // personal accounts have no directory, and a missing permission just leaves that source out.
  searchPeople: async (q) => {
    if (!config.features.contactPhotos) return [];
    // Google asks for an empty "warm-up" search before the first real one, so its cache is ready.
    if (!peopleWarm) {
      peopleWarm = true;
      await Promise.allSettled([
        request(`${PEOPLE}/people:searchContacts`, { query: { query: '', readMask: 'names' } }),
        request(`${PEOPLE}/otherContacts:search`, { query: { query: '', readMask: 'names' } })
      ]);
    }
    const mask = 'names,emailAddresses,photos';
    const [mine, dir, other] = await Promise.allSettled([
      request<GSearchResult>(`${PEOPLE}/people:searchContacts`, { query: { query: q, readMask: mask, pageSize: 6 } }),
      request<GSearchResult>(`${PEOPLE}/people:searchDirectoryPeople`, { query: { query: q, readMask: mask, sources: 'DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE', pageSize: 6 } }),
      request<GSearchResult>(`${PEOPLE}/otherContacts:search`, { query: { query: q, readMask: mask, pageSize: 6 } })
    ]);
    const out = new Map<string, PersonHit>();
    if (mine.status === 'fulfilled') toHits((mine.value.results ?? []).map((r) => r.person ?? {}), out);
    if (dir.status === 'fulfilled') toHits(dir.value.people ?? [], out);
    if (other.status === 'fulfilled') toHits((other.value.results ?? []).map((r) => r.person ?? {}), out);
    return [...out.values()];
  },
  listContacts: async () => {
    if (!config.features.contactPhotos) return [];
    const out: ContactCard[] = [];
    let pageToken: string | undefined;
    for (let page = 0; page < 5; page++) {
      const r = await request<{ connections?: GFullPerson[]; nextPageToken?: string }>(`${PEOPLE}/people/me/connections`, {
        query: { personFields: 'names,emailAddresses,phoneNumbers,photos,organizations', sortOrder: 'FIRST_NAME_ASCENDING', pageSize: 1000, pageToken }
      });
      for (const p of r.connections ?? []) {
        const c = toCard(p, 'contact');
        if (c.name || c.emails.length) out.push(c);
      }
      pageToken = r.nextPageToken;
      if (!pageToken) break;
    }
    return out;
  },
  findContact: async (email) => {
    if (!config.features.contactPhotos) return null;
    const want = email.trim().toLowerCase();
    const match = (people: GFullPerson[]) => people.find((p) => p.emailAddresses?.some((e) => e.value?.trim().toLowerCase() === want));
    const tries: [() => Promise<GFullPerson[]>, ContactCard['source']][] = [
      [async () => ((await request<{ results?: { person?: GFullPerson }[] }>(`${PEOPLE}/people:searchContacts`, { query: { query: email, readMask: CARD_FIELDS, pageSize: 10 } })).results ?? []).map((r) => r.person ?? {}), 'contact'],
      [async () => (await request<{ people?: GFullPerson[] }>(`${PEOPLE}/people:searchDirectoryPeople`, { query: { query: email, readMask: CARD_FIELDS, sources: 'DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE', pageSize: 10 } })).people ?? [], 'directory'],
      [async () => ((await request<{ results?: { person?: GFullPerson }[] }>(`${PEOPLE}/otherContacts:search`, { query: { query: email, readMask: OTHER_FIELDS, pageSize: 10 } })).results ?? []).map((r) => r.person ?? {}), 'other']
    ];
    for (const [run, source] of tries) {
      try {
        const p = match(await run());
        if (p) return toCard(p, source);
      } catch (e) {
        if (e instanceof AuthRequired) throw e;
      }
    }
    return null;
  },
  contactPhotos: async () => {
    const out: Record<string, string> = {};
    const sources: [string, Query, 'connections' | 'otherContacts' | 'people'][] = [
      [`${PEOPLE}/people/me/connections`, { personFields: 'emailAddresses,photos' }, 'connections'],
      [`${PEOPLE}/people:listDirectoryPeople`, { readMask: 'emailAddresses,photos', sources: 'DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE' }, 'people'],
      [`${PEOPLE}/otherContacts`, { readMask: 'emailAddresses,photos' }, 'otherContacts']
    ];
    for (const [url, query, key] of sources) {
      try {
        await collectPhotos(url, query, key, out);
      } catch (e) {
        if (e instanceof AuthRequired) throw e;
      }
    }
    return out;
  },
  listLabels: async () => (await get<{ labels?: GLabel[] }>('/labels')).labels ?? [],
  getLabel: (id) => get<GLabel>(`/labels/${encodeURIComponent(id)}`),
  createLabel: (name) =>
    post<GLabel>('/labels', { name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }),
  updateLabel: (id, patch) =>
    request<GLabel>(`${GMAIL}/labels/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  deleteLabel: (id) => request<void>(`${GMAIL}/labels/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  listThreads: (p: ListThreadsParams, opts) =>
    request<GThreadList>(`${GMAIL}/threads`, {
      query: {
        q: p.q,
        labelIds: p.labelIds,
        pageToken: p.pageToken,
        maxResults: p.maxResults ?? 50,
        includeSpamTrash: p.includeSpamTrash || undefined
      },
      urgent: opts?.priority
    }),
  getThread: (id, format, opts) =>
    request<GThread>(`${GMAIL}/threads/${encodeURIComponent(id)}`, {
      query: { format, metadataHeaders: format === 'metadata' ? META_HEADERS : undefined },
      urgent: opts?.priority
    }),
  getThreads: (ids, opts) =>
    batchGet<GThread>(
      ids.map((id) => `/threads/${encodeURIComponent(id)}${qs({ format: 'metadata', metadataHeaders: META_HEADERS })}`),
      opts
    ),
  getLabels: async (ids) => batchGet<GLabel>(ids.map((id) => `/labels/${encodeURIComponent(id)}`)),
  history: async (start, types, pages = 1) => {
    try {
      const ids = new Set<string>();
      let changed = false;
      let historyId: string | undefined;
      let pageToken: string | undefined;
      for (let page = 0; page < pages; page++) {
        const r = await get<{ history?: { messages?: { threadId?: string }[] }[]; historyId?: string; nextPageToken?: string }>('/history', {
          startHistoryId: start,
          historyTypes: types,
          maxResults: pages > 1 ? 500 : 100,
          pageToken,
          fields: 'history(id,messages/threadId),historyId,nextPageToken'
        });
        for (const m of (r.history ?? []).flatMap((h) => h.messages ?? [])) if (m.threadId) ids.add(m.threadId);
        changed ||= !!(r.history?.length || r.nextPageToken);
        historyId = r.historyId;
        pageToken = r.nextPageToken;
        if (!pageToken) break;
      }
      return { changed, historyId, ...(pageToken ? {} : { threadIds: [...ids] }) };
    } catch (e) {
      // Too old a starting point (Google keeps about a week): treat everything as changed.
      if (e instanceof ApiError && e.status === 404) return { changed: true };
      throw e;
    }
  },
  modifyThread: async (id, add, remove) => {
    await change(id, 'modify', { addLabelIds: add, removeLabelIds: remove });
  },
  trashThread: async (id) => {
    await change(id, 'trash');
  },
  untrashThread: async (id) => {
    await change(id, 'untrash');
  },
  // Big files on a slow connection take a while: a longer limit than other reads.
  getAttachment: async (mid, aid) =>
    (await request<{ data: string }>(GMAIL + `/messages/${encodeURIComponent(mid)}/attachments/${encodeURIComponent(aid)}`, { timeout: 180_000 })).data,
  listFileMessages: async (q, pageToken) => {
    const list = await get<{ messages?: { id: string }[]; nextPageToken?: string }>('/messages', { q, pageToken, maxResults: 40 });
    const ids = (list.messages ?? []).map((m) => m.id);
    const got = await batchGet<GMessage>(ids.map((id) => `/messages/${encodeURIComponent(id)}${qs({ format: 'full', fields: PARTS_FIELDS })}`));
    return { messages: got.filter((m): m is GMessage => !!m), nextPageToken: list.nextPageToken };
  },
  getRawMessage: async (mid) => (await get<GMessage>(`/messages/${encodeURIComponent(mid)}`, { format: 'raw' })).raw ?? '',
  send: (raw, threadId) => (big(raw) ? upload<GMessage>('POST', '/messages/send', { threadId }, raw, 100) : post<GMessage>('/messages/send', { raw, threadId })),
  listDrafts: async () => {
    const out: GDraft[] = [];
    let pageToken: string | undefined;
    do {
      const r = await get<{ drafts?: GDraft[]; nextPageToken?: string }>('/drafts', { pageToken, maxResults: 500 });
      out.push(...(r.drafts ?? []));
      pageToken = r.nextPageToken;
    } while (pageToken && out.length < 2000);
    return out;
  },
  getDraft: (id) => get<GDraft>(`/drafts/${encodeURIComponent(id)}`, { format: 'full' }),
  createDraft: (raw, threadId) =>
    big(raw) ? upload<GDraft>('POST', '/drafts', { message: { threadId } }, raw, 10) : post<GDraft>('/drafts', { message: { raw, threadId } }),
  updateDraft: (id, raw, threadId) =>
    big(raw)
      ? upload<GDraft>('PUT', `/drafts/${encodeURIComponent(id)}`, { id, message: { threadId } }, raw, 15)
      : request<GDraft>(`${GMAIL}/drafts/${encodeURIComponent(id)}`, { method: 'PUT', body: JSON.stringify({ id, message: { raw, threadId } }) }),
  deleteDraft: (id) => request<void>(`${GMAIL}/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  sendDraft: (id) => post<GMessage>('/drafts/send', { id }),
  listSendAs: async () => (await get<{ sendAs?: GSendAs[] }>('/settings/sendAs')).sendAs ?? [],
  updateSendAs: (email, patch) =>
    request<GSendAs>(`${GMAIL}/settings/sendAs/${encodeURIComponent(email)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch)
    }),
  getVacation: () => get<GVacation>('/settings/vacation'),
  setVacation: (v) => request<GVacation>(`${GMAIL}/settings/vacation`, { method: 'PUT', body: JSON.stringify(v) }),
  listFilters: async () => (await get<{ filter?: GFilter[] }>('/settings/filters')).filter ?? [],
  createFilter: (f) => post<GFilter>('/settings/filters', f),
  deleteFilter: (id) => request<void>(`${GMAIL}/settings/filters/${id}`, { method: 'DELETE' }),
  getImap: () => get('/settings/imap'),
  getPop: () => get('/settings/pop'),
  getAutoForwarding: () => get('/settings/autoForwarding'),
  todayEvents: async () => {
    const from = startOfDay();
    const to = new Date(from.getTime() + 86_400_000);
    const hex = (c?: string) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined);
    const [r, cal, labelled] = await Promise.all([
      // eventLabelVersion=1 makes Google include each event's label (Calendar's colour labels since mid-2026).
      request<{ items?: CalendarEvent[] }>('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
        query: { timeMin: from.toISOString(), timeMax: to.toISOString(), singleEvents: true, orderBy: 'startTime', maxResults: 20, eventLabelVersion: 1 }
      }),
      // The calendar's own colour, for events without one. Needs the calendar-list permission; falls back to Google's default.
      request<{ backgroundColor?: string }>('https://www.googleapis.com/calendar/v3/users/me/calendarList/primary').catch(() => ({ backgroundColor: undefined })),
      // The calendar's colour labels (id → colour). Needs the calendars permission; without it, labelled events use the older colours.
      request<{ labelProperties?: { eventLabels?: { id?: string; backgroundColor?: string }[] } }>('https://www.googleapis.com/calendar/v3/calendars/primary', {
        query: { fields: 'labelProperties', eventLabelVersion: 1 }
      }).catch(() => ({ labelProperties: undefined }))
    ]);
    const labels = new Map<string, string>();
    for (const l of labelled.labelProperties?.eventLabels ?? []) {
      const c = hex(l.backgroundColor);
      if (l.id && c) labels.set(l.id, c);
    }
    const base = hex(cal.backgroundColor) ?? CALENDAR_DEFAULT;
    return (r.items ?? []).map((e) => ({
      ...e,
      color: (e.eventLabelId && labels.get(e.eventLabelId)) || (e.colorId && EVENT_COLORS[e.colorId]) || base
    }));
  },
  listTasks: async () => {
    const r = await request<{ items?: TaskItem[] }>('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks', {
      query: { showCompleted: false, maxResults: 50 }
    });
    return r.items ?? [];
  },
  addTask: (title, notes) =>
    request<TaskItem>('https://tasks.googleapis.com/tasks/v1/lists/@default/tasks', {
      method: 'POST',
      body: JSON.stringify({ title, notes })
    }),
  completeTask: async (id, done) => {
    await request(`https://tasks.googleapis.com/tasks/v1/lists/@default/tasks/${id}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: done ? 'completed' : 'needsAction' })
    });
  },
  loadHome: async () => {
    if (!homeFileId) {
      const r = await request<{ files?: { id: string }[] }>(DRIVE, {
        query: { spaces: 'appDataFolder', q: `name = '${HOME_FILE}' and trashed = false`, fields: 'files(id)', pageSize: 1 }
      });
      homeFileId = r.files?.[0]?.id;
    }
    if (!homeFileId) return null;
    return request<HomeFile>(`${DRIVE}/${homeFileId}`, { query: { alt: 'media' } });
  },
  saveHome: async (data) => {
    if (!homeFileId) {
      await gmailBackend.loadHome();
      if (!homeFileId) {
        const f = await request<{ id: string }>(DRIVE, {
          method: 'POST',
          body: JSON.stringify({ name: HOME_FILE, parents: ['appDataFolder'], mimeType: 'application/json' })
        });
        homeFileId = f.id;
      }
    }
    await request(`${DRIVE_UPLOAD}/${homeFileId}`, { method: 'PATCH', query: { uploadType: 'media' }, body: JSON.stringify(data) });
  },
  loadSettings: async () => {
    if (!settingsFileId) {
      const r = await request<{ files?: { id: string }[] }>(DRIVE, {
        query: { spaces: 'appDataFolder', q: `name = '${SETTINGS_FILE}' and trashed = false`, fields: 'files(id)', pageSize: 1 }
      });
      settingsFileId = r.files?.[0]?.id;
    }
    if (!settingsFileId) return null;
    return request<SyncedSettings>(`${DRIVE}/${settingsFileId}`, { query: { alt: 'media' } });
  },
  saveSettings: async (data) => {
    if (!settingsFileId) {
      await gmailBackend.loadSettings();
      if (!settingsFileId) {
        const f = await request<{ id: string }>(DRIVE, {
          method: 'POST',
          body: JSON.stringify({ name: SETTINGS_FILE, parents: ['appDataFolder'], mimeType: 'application/json' })
        });
        settingsFileId = f.id;
      }
    }
    await request(`${DRIVE_UPLOAD}/${settingsFileId}`, { method: 'PATCH', query: { uploadType: 'media' }, body: JSON.stringify(data) });
  },
  loadNotes: async () => {
    const id = await findNotesFile();
    if (!id) return {};
    return cleanNotes(await request<unknown>(`${DRIVE}/${id}`, { query: { alt: 'media' } }));
  },
  saveNotes: async (notes) => {
    let id = await findNotesFile();
    if (!id) {
      const f = await request<{ id: string }>(DRIVE, {
        method: 'POST',
        body: JSON.stringify({ name: NOTES_FILE, parents: ['appDataFolder'], mimeType: 'application/json' })
      });
      id = notesFileId = f.id;
    }
    await request(`${DRIVE_UPLOAD}/${id}`, {
      method: 'PATCH',
      query: { uploadType: 'media' },
      body: JSON.stringify({ version: 1, notes })
    });
  },
  loadStickies: async () => {
    if (!stickiesFileId) {
      const r = await request<{ files?: { id: string }[] }>(DRIVE, {
        query: { spaces: 'appDataFolder', q: `name = '${STICKIES_FILE}' and trashed = false`, fields: 'files(id)', pageSize: 1 }
      });
      stickiesFileId = r.files?.[0]?.id;
    }
    if (!stickiesFileId) return null;
    return request<StickiesFile>(`${DRIVE}/${stickiesFileId}`, { query: { alt: 'media' } });
  },
  saveStickies: async (file) => {
    if (!stickiesFileId) {
      await gmailBackend.loadStickies();
      if (!stickiesFileId) {
        const f = await request<{ id: string }>(DRIVE, {
          method: 'POST',
          body: JSON.stringify({ name: STICKIES_FILE, parents: ['appDataFolder'], mimeType: 'application/json' })
        });
        stickiesFileId = f.id;
      }
    }
    await request(`${DRIVE_UPLOAD}/${stickiesFileId}`, { method: 'PATCH', query: { uploadType: 'media' }, body: JSON.stringify(file) });
  },
  loadSnippets: async () => {
    if (!snippetsFileId) {
      const r = await request<{ files?: { id: string }[] }>(DRIVE, {
        query: { spaces: 'appDataFolder', q: `name = '${SNIPPETS_FILE}' and trashed = false`, fields: 'files(id)', pageSize: 1 }
      });
      snippetsFileId = r.files?.[0]?.id;
    }
    if (!snippetsFileId) return null;
    return request<SnippetsFile>(`${DRIVE}/${snippetsFileId}`, { query: { alt: 'media' } });
  },
  saveSnippets: async (file) => {
    if (!snippetsFileId) {
      await gmailBackend.loadSnippets();
      if (!snippetsFileId) {
        const f = await request<{ id: string }>(DRIVE, {
          method: 'POST',
          body: JSON.stringify({ name: SNIPPETS_FILE, parents: ['appDataFolder'], mimeType: 'application/json' })
        });
        snippetsFileId = f.id;
      }
    }
    await request(`${DRIVE_UPLOAD}/${snippetsFileId}`, { method: 'PATCH', query: { uploadType: 'media' }, body: JSON.stringify(file) });
  }
};

export async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      out[idx] = await fn(items[idx]);
    }
  });
  await Promise.all(workers);
  return out;
}
