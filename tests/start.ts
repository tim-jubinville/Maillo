import 'fake-indexeddb/auto';
import { vi } from 'vitest';
import { FakeGmail } from './fakeGmail';

type Store = typeof import('../src/store');

/** What the page before left running: its timers and listeners go with it, as when a tab is closed. */
let leftovers: (() => void)[] = [];

function watchLeftovers() {
  const { setTimeout: later, setInterval: every } = globalThis;
  vi.stubGlobal('setTimeout', (...a: Parameters<typeof later>) => {
    const id = later(...a);
    leftovers.push(() => clearTimeout(id));
    return id;
  });
  vi.stubGlobal('setInterval', (...a: Parameters<typeof every>) => {
    const id = every(...a);
    leftovers.push(() => clearInterval(id));
    return id;
  });
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    target.addEventListener = (type: string, fn: never, o?: never) => {
      add(type, fn, o);
      leftovers.push(() => target.removeEventListener(type, fn, o));
    };
  }
}
watchLeftovers();

/** Starts Maillo's store, signed in through session.php, against a fake Gmail. Each call is a fresh page load. */
export async function start(gmail: FakeGmail, opts: { hash?: string; boot?: boolean; prefs?: object; keep?: boolean } = {}): Promise<Store> {
  leftovers.forEach((undo) => undo());
  leftovers = [];
  vi.resetModules();
  if (!opts.keep) {
    localStorage.clear();
    indexedDB = new IDBFactory();
  }
  sessionStorage.clear();
  localStorage.setItem('maillo.prefs', JSON.stringify({ tabs: false, undoSeconds: 0, ...opts.prefs }));
  window.MAILLO_CONFIG = { googleClientId: 'x.apps.googleusercontent.com', features: { staySignedIn: true } } as never;
  (window as any).google = { accounts: { oauth2: { initTokenClient: () => ({ requestAccessToken() {} }), initCodeClient: () => ({ requestCode() {} }), revoke() {} } } };
  Object.defineProperty(document, 'hasFocus', { value: () => true, configurable: true });
  vi.stubGlobal('fetch', gmail.fetch);
  location.hash = opts.hash ?? '#/inbox';
  const store = await import('../src/store');
  if (opts.boot !== false) {
    await store.boot();
    await until(() => store.getState().phase === 'ready' && !store.getState().list.loading);
  }
  return store;
}

export async function until(ok: () => unknown, ms = 6000): Promise<void> {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error(`Never happened: ${ok}`);
    await sleep(5);
  }
}

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export const ids = (s: Store) => s.getState().list.rows.map((r) => r.id);
