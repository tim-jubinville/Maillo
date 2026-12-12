import { parseMessage, type Address, type Attachment } from './gmail/mime';
import type { GMessage } from './gmail/types';
import { api } from './store';

// The Attachments page: every file across your mail, newest first. Gmail's search narrows the messages
// (has:attachment, file types, sender, dates, your words); each message's files are then read from its
// part structure only, never its bodies. Nothing is stored: results stay in memory until the page reloads.

export type FileKind = 'pdf' | 'doc' | 'sheet' | 'slides' | 'image' | 'archive' | 'media' | 'other';
export type FileWhen = 'any' | 'week' | 'month' | 'year' | 'older';
export type FileSort = 'newest' | 'largest';

export const FILE_KINDS: Exclude<FileKind, 'other'>[] = ['pdf', 'doc', 'sheet', 'slides', 'image', 'archive', 'media'];
export const FILE_WHENS: FileWhen[] = ['any', 'week', 'month', 'year', 'older'];

const EXTS: Record<Exclude<FileKind, 'other'>, string[]> = {
  pdf: ['pdf'],
  doc: ['doc', 'docx', 'odt', 'rtf', 'txt', 'pages', 'md'],
  sheet: ['xls', 'xlsx', 'csv', 'tsv', 'ods', 'numbers'],
  slides: ['ppt', 'pptx', 'key', 'odp'],
  image: ['jpg', 'jpeg', 'png', 'gif', 'heic', 'heif', 'webp', 'bmp', 'tif', 'tiff', 'svg', 'avif'],
  archive: ['zip', 'rar', '7z', 'gz', 'tgz', 'tar'],
  media: ['mp3', 'm4a', 'wav', 'aac', 'mp4', 'mov', 'm4v', 'avi', 'webm']
};

const MIMES: [RegExp, FileKind][] = [
  [/pdf/, 'pdf'],
  [/sheet|excel|csv/, 'sheet'],
  [/presentation|powerpoint/, 'slides'],
  [/word|opendocument\.text|rtf|^text\//, 'doc'],
  [/^image\//, 'image'],
  [/zip|compressed|x-tar|gzip|rar|7z/, 'archive'],
  [/^(audio|video)\//, 'media']
];

export function kindOf(filename: string, mimeType: string): FileKind {
  const e = filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : '';
  for (const k of FILE_KINDS) if (EXTS[k].includes(e)) return k;
  return MIMES.find(([re]) => re.test(mimeType.toLowerCase()))?.[1] ?? 'other';
}

export interface FileItem extends Attachment {
  key: string;
  threadId: string;
  kind: FileKind;
  date: Date;
  from: Address;
  subject: string;
  /** Sent by you. */
  mine: boolean;
}

export interface FileFilters {
  text: string;
  kind: FileKind | 'all';
  /** '' for anyone, 'me' for files you sent, else a sender's address. */
  from: string;
  when: FileWhen;
}

export const NO_FILTERS: FileFilters = { text: '', kind: 'all', from: '', when: 'any' };

/** Signatures and calendar invitations are parts of a message, not files anyone looks for. */
const NOT_FILES = /pkcs7-signature|pgp-signature|pgp-keys|^text\/calendar|^message\/delivery-status/i;

export function filesOf(m: GMessage): FileItem[] {
  const p = parseMessage(m);
  const mine = p.labelIds.includes('SENT');
  return p.attachments
    .filter((a) => !a.inline && a.attachmentId && !NOT_FILES.test(a.mimeType))
    .map((a, i) => ({
      ...a,
      key: `${m.id}:${i}:${a.filename}`,
      threadId: m.threadId,
      kind: kindOf(a.filename, a.mimeType),
      date: p.date,
      from: p.from,
      subject: p.subject,
      mine
    }));
}

/** What Gmail is asked: the filters it can apply itself. */
export function fileQuery(f: FileFilters): string {
  const q = ['has:attachment', '-in:drafts'];
  if (f.kind !== 'all' && f.kind !== 'other') q.push(`{${EXTS[f.kind].map((e) => `filename:${e}`).join(' ')}}`);
  if (f.from === 'me') q.push('from:me');
  else if (f.from) q.push(`from:${f.from}`);
  const since = { week: 'newer_than:7d', month: 'newer_than:1m', year: 'newer_than:1y', older: 'older_than:1y', any: '' }[f.when];
  if (since) q.push(since);
  if (f.text.trim()) q.push(f.text.trim());
  return q.join(' ');
}

const DAY = 86_400_000;
const AGES: Record<FileWhen, [number, number]> = { any: [0, Infinity], week: [0, 7 * DAY], month: [0, 31 * DAY], year: [0, 366 * DAY], older: [365 * DAY, Infinity] };

/** The same filters on each file: a message with a PDF and a photo matches "PDFs" but only its PDF is shown. */
export function keepFile(x: FileItem, f: FileFilters, now = Date.now()): boolean {
  if (f.kind !== 'all' && x.kind !== f.kind) return false;
  if (f.from === 'me' && !x.mine) return false;
  if (f.from && f.from !== 'me' && x.from.email.toLowerCase() !== f.from.toLowerCase()) return false;
  const age = now - x.date.getTime();
  const [lo, hi] = AGES[f.when];
  return age >= lo && age <= hi;
}

export interface FileResults {
  items: FileItem[];
  next?: string;
  done: boolean;
}

/** Results per search, so going back to a search (or to the page) shows it at once. */
const results = new Map<string, FileResults>();

export function cachedFiles(f: FileFilters): FileResults | undefined {
  return results.get(fileQuery(f));
}

/** One more page of messages for these filters (the first when there's none yet). */
export async function loadFiles(f: FileFilters, more = false): Promise<FileResults> {
  const q = fileQuery(f);
  const prev = more ? results.get(q) : undefined;
  if (prev?.done) return prev;
  const page = await api.listFileMessages(q, prev?.next);
  const seen = new Set(prev?.items.map((x) => x.key));
  const items = [...(prev?.items ?? []), ...page.messages.flatMap(filesOf).filter((x) => !seen.has(x.key) && keepFile(x, f))];
  const r: FileResults = { items, next: page.nextPageToken, done: !page.nextPageToken };
  results.set(q, r);
  return r;
}

/** Forget every search, so the page asks Gmail again (refresh). */
export function clearFiles() {
  results.clear();
}

// Image previews: downloaded only when the card scrolls into view, a few at a time, kept for this visit.
const PREVIEWABLE = /^image\/(png|jpe?g|gif|webp|avif|bmp)$/i;
const PREVIEW_MAX = 6 * 1024 * 1024;
const previews = new Map<string, Promise<string | undefined>>();
let running = 0;
const queue: (() => void)[] = [];

export function canPreview(x: FileItem): boolean {
  return x.kind === 'image' && PREVIEWABLE.test(x.mimeType.split(';')[0].trim()) && x.size <= PREVIEW_MAX;
}

async function turn<T>(run: () => Promise<T>): Promise<T> {
  if (running >= 3) await new Promise<void>((r) => queue.push(r));
  running++;
  try {
    return await run();
  } finally {
    running--;
    queue.shift()?.();
  }
}

export function previewOf(x: FileItem): Promise<string | undefined> {
  let p = previews.get(x.key);
  if (!p) {
    p = turn(async () => {
      const data = await api.getAttachment(x.messageId, x.attachmentId!);
      const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      return URL.createObjectURL(new Blob([bytes], { type: x.mimeType }));
    }).catch(() => {
      previews.delete(x.key);
      return undefined;
    });
    previews.set(x.key, p);
  }
  return p;
}

/** Senders of every file found so far (in any search), most files first: the choices of the "From" filter. */
export function topSenders(limit = 12): Address[] {
  const by = new Map<string, { a: Address; n: number }>();
  const seen = new Set<string>();
  for (const x of [...results.values()].flatMap((r) => r.items)) {
    if (seen.has(x.key)) continue;
    seen.add(x.key);
    if (x.mine || !x.from.email) continue;
    const k = x.from.email.toLowerCase();
    const cur = by.get(k);
    if (cur) cur.n++;
    else by.set(k, { a: x.from, n: 1 });
  }
  return [...by.values()].sort((a, b) => b.n - a.n).slice(0, limit).map((v) => v.a);
}
