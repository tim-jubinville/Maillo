/**
 * Mail kept on this device between visits, in IndexedDB: conversation headers (rows), what each list
 * showed last, labels and counts, and recently opened conversations for reading offline.
 * It belongs to one account: opening it for another account empties it first, and signing out deletes it.
 * Without IndexedDB (some private windows) everything still works, from memory only.
 */
import type { GThread } from './gmail/types';
import type { ThreadRow } from './model';

const DB = 'maillo-cache';
const VERSION = 1;
const ROWS = 'rows';
const THREADS = 'threads';
const META = 'meta';
/** Full conversations kept for offline reading; the least recently opened go first. */
const THREAD_MAX = 150;

let db: IDBDatabase | null = null;
let owner = '';

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

const OFF_KEY = 'maillo.noDeviceCache';

/** Whether this device keeps mail between visits (Settings → General; per device, never synced). */
export function deviceCacheOn(): boolean {
  try {
    return localStorage.getItem(OFF_KEY) !== '1';
  } catch {
    return true;
  }
}

/** Turns keeping mail on this device on or off; off deletes what's kept right away. */
export async function setDeviceCache(on: boolean) {
  try {
    if (on) localStorage.removeItem(OFF_KEY);
    else localStorage.setItem(OFF_KEY, '1');
  } catch {
    /* can't remember the choice: this visit only */
  }
  if (!on) await clearCache();
}

let opening: Promise<IDBDatabase | null> | undefined;

/** Safari can leave a database call unanswered: nothing shown on screen may wait on one for longer than this. */
const PATIENCE = 2500;

function within<T>(p: Promise<T>, fallback: T, ms = PATIENCE): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    p.then(
      (v) => (clearTimeout(timer), resolve(v)),
      () => (clearTimeout(timer), resolve(fallback))
    );
  });
}

function open(): Promise<IDBDatabase | null> {
  if (db) return Promise.resolve(db);
  if (typeof indexedDB === 'undefined' || !deviceCacheOn()) return Promise.resolve(null);
  // One connection, however many ask at once: a stray second one would hold up deleting the cache.
  opening ??= within(connect(), null).finally(() => (opening = undefined));
  return opening;
}

function connect(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let r: IDBOpenDBRequest;
    try {
      r = indexedDB.open(DB, VERSION);
    } catch {
      return resolve(null);
    }
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains(ROWS)) d.createObjectStore(ROWS, { keyPath: 'id' });
      if (!d.objectStoreNames.contains(THREADS)) d.createObjectStore(THREADS, { keyPath: 'id' }).createIndex('at', 'at');
      if (!d.objectStoreNames.contains(META)) d.createObjectStore(META);
    };
    r.onsuccess = () => {
      const d = r.result;
      if (db) {
        // Answered after we had given up on it and opened another.
        d.close();
        return resolve(db);
      }
      db = d;
      const gone = () => {
        if (db === d) db = null;
      };
      // Another tab deleting the cache (signing out) must not wait on this one.
      d.onversionchange = () => {
        d.close();
        gone();
      };
      // iOS closes the connection when the app has been in the background: the next use opens it again.
      d.onclose = gone;
      resolve(d);
    };
    r.onerror = () => resolve(null);
    r.onblocked = () => resolve(null);
  });
}

/** Starts a transaction, opening the connection again if the system closed it behind our back. */
async function begin(stores: string | string[], mode: IDBTransactionMode = 'readonly'): Promise<IDBTransaction | null> {
  for (let again = false; ; again = true) {
    const d = await open();
    if (!d) return null;
    try {
      return d.transaction(stores, mode);
    } catch (e) {
      if (again) throw e;
      d.close();
      if (db === d) db = null;
    }
  }
}

export interface ListSnap {
  ids: string[];
  next?: string;
  estimate?: number;
  /** Listed by Gmail but not read yet when this was kept. */
  rest?: number;
}

export interface Warm {
  rows: ThreadRow[];
  meta: Record<string, unknown>;
}

/** Opens the cache for one account and reads what it holds; empties it if it belonged to someone else. */
export async function openCache(account: string): Promise<Warm> {
  const me = account.toLowerCase();
  owner = me;
  return within(readAll(me), { rows: [], meta: {} });
}

async function readAll(me: string): Promise<Warm> {
  try {
    const tx = await begin([ROWS, META, THREADS], 'readwrite');
    if (!tx) return { rows: [], meta: {} };
    const meta = tx.objectStore(META);
    const was = await req(meta.get('owner'));
    if (was !== me) {
      tx.objectStore(ROWS).clear();
      tx.objectStore(THREADS).clear();
      meta.clear();
      meta.put(me, 'owner');
      await done(tx);
      return { rows: [], meta: {} };
    }
    const [rows, keys, values] = await Promise.all([
      req(tx.objectStore(ROWS).getAll() as IDBRequest<ThreadRow[]>),
      req(meta.getAllKeys()),
      req(meta.getAll())
    ]);
    await done(tx);
    const out: Record<string, unknown> = {};
    keys.forEach((k, i) => (out[String(k)] = values[i]));
    return { rows: rows.filter((r) => r?.id).map((r) => ({ ...r, date: new Date(r.date) })), meta: out };
  } catch {
    return { rows: [], meta: {} };
  }
}

/** The account this device's cache belongs to, if it has one (without opening it for anyone). */
export async function cacheOwner(): Promise<string> {
  try {
    const tx = await begin(META);
    return tx ? String((await req(tx.objectStore(META).get('owner'))) ?? '') : '';
  } catch {
    return '';
  }
}

export async function saveRows(put: ThreadRow[], remove: string[]) {
  if (!owner || (!put.length && !remove.length)) return;
  try {
    const tx = await begin(ROWS, 'readwrite');
    if (!tx || !owner) return;
    const s = tx.objectStore(ROWS);
    for (const r of put) s.put(r);
    for (const id of remove) s.delete(id);
    await done(tx);
  } catch {
    /* storage full or unavailable: memory only */
  }
}

export async function saveMeta(key: string, value: unknown) {
  if (!owner) return;
  try {
    const tx = await begin(META, 'readwrite');
    if (!tx || !owner) return;
    tx.objectStore(META).put(value, key);
    await done(tx);
  } catch {
    /* memory only */
  }
}

// Recently opened conversations, in memory for this visit and on disk for the next (and for offline).
const threads = new Map<string, GThread>();

export async function getThread(id: string): Promise<GThread | undefined> {
  const hit = threads.get(id);
  if (hit) return hit;
  if (!owner) return undefined;
  const read = async () => {
    const tx = await begin(THREADS);
    return tx ? ((await req(tx.objectStore(THREADS).get(id))) as { thread: GThread } | undefined) : undefined;
  };
  // Opening a conversation waits on this: past a moment, asking Google is quicker.
  const rec = await within(read(), undefined, 800);
  if (rec?.thread && !threads.has(id)) threads.set(id, rec.thread);
  return threads.get(id) ?? rec?.thread;
}

let trimAt = 0;

export async function putThread(th: GThread) {
  threads.delete(th.id);
  threads.set(th.id, th);
  while (threads.size > THREAD_MAX) threads.delete(threads.keys().next().value!);
  if (!owner) return;
  try {
    const tx = await begin(THREADS, 'readwrite');
    if (!tx || !owner) return;
    const s = tx.objectStore(THREADS);
    s.put({ id: th.id, at: Date.now(), thread: th });
    // Every so often, drop the conversations opened longest ago.
    if (Date.now() - trimAt > 60_000) {
      trimAt = Date.now();
      const count = await req(s.count());
      if (count > THREAD_MAX) {
        let extra = count - THREAD_MAX;
        const cur = s.index('at').openCursor();
        cur.onsuccess = () => {
          const c = cur.result;
          if (!c || extra-- <= 0) return;
          c.delete();
          c.continue();
        };
      }
    }
    await done(tx);
  } catch {
    /* memory only */
  }
}

export function forgetThread(id: string) {
  threads.delete(id);
}

/** Deletes everything kept on this device (signing out, or switching account). */
export async function clearCache() {
  threads.clear();
  owner = '';
  db?.close();
  db = null;
  if (typeof indexedDB === 'undefined') return;
  const gone = new Promise<void>((resolve) => {
    try {
      const r = indexedDB.deleteDatabase(DB);
      r.onsuccess = r.onerror = r.onblocked = () => resolve();
    } catch {
      resolve();
    }
  });
  await within(gone, undefined);
}
