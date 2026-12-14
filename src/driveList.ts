// A list kept in one JSON file in Drive's hidden app folder (Stickies, snippets). Each save
// merges with the copy in Drive, so two devices editing different items never undo each other:
// the newest change to an item wins, and deletions are remembered for a while so they reach
// every device.

export interface SyncedItem {
  id: string;
  created: number;
  updated: number;
}

export type DriveListBackend = {
  load(): Promise<unknown>;
  save(file: unknown): Promise<void>;
};

export type DriveListState<T> = { items: T[] | null; error: boolean; saving: boolean };

const FORGET_DELETED = 60 * 86_400_000;

type Inner<T> = { items: T[]; deleted: Record<string, number> };

export function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * `key` is the name of the array in the file (`stickies`, `snippets`); `clean` checks one item read
 * from Drive and returns null to drop it; `sort` orders the list for display.
 */
export function driveList<T extends SyncedItem>(opts: { key: string; clean: (raw: Record<string, unknown>) => T | null; sort: (list: T[]) => T[] }) {
  let api: DriveListBackend | null = null;
  let file: Inner<T> = { items: [], deleted: {} };
  let state: DriveListState<T> = { items: null, error: false, saving: false };
  let lastPull = 0;
  let timer: number | undefined;
  let dirty = false;
  const listeners = new Set<() => void>();

  function emit(patch: Partial<DriveListState<T>>) {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  }

  function clean(raw: unknown): Inner<T> {
    const f = raw as Record<string, unknown> | null;
    const list = f?.[opts.key];
    const items: T[] = [];
    for (const x of Array.isArray(list) ? list : []) {
      if (!x || typeof x !== 'object' || typeof (x as SyncedItem).id !== 'string') continue;
      const item = opts.clean(x as Record<string, unknown>);
      if (item) items.push({ ...item, created: Number(item.created) || 0, updated: Number(item.updated) || 0 });
    }
    const deleted: Record<string, number> = {};
    const now = Date.now();
    const d = f?.deleted;
    for (const [id, at] of Object.entries(d && typeof d === 'object' ? d : {})) {
      if (Number(at) > now - FORGET_DELETED) deleted[id] = Number(at);
    }
    return { items, deleted };
  }

  /** Newest change per item; a deletion wins over any edit made before it. */
  function merge(a: Inner<T>, b: Inner<T>): Inner<T> {
    const deleted = { ...a.deleted };
    for (const [id, at] of Object.entries(b.deleted)) deleted[id] = Math.max(deleted[id] ?? 0, at);
    const byId = new Map<string, T>();
    for (const s of [...a.items, ...b.items]) {
      const cur = byId.get(s.id);
      if (!cur || s.updated > cur.updated) byId.set(s.id, s);
    }
    const items = [...byId.values()].filter((s) => !(deleted[s.id] >= s.updated));
    return { items: opts.sort(items), deleted };
  }

  const toFile = (f: Inner<T>) => ({ version: 1, [opts.key]: f.items, deleted: f.deleted });

  async function push() {
    if (!api) return;
    emit({ saving: true });
    try {
      const remote = clean(await api.load());
      file = merge(remote, file);
      await api.save(toFile(file));
      dirty = false;
      emit({ items: file.items, saving: false });
    } catch {
      // Try again shortly; the local copy stays as it is.
      emit({ saving: false });
      clearTimeout(timer);
      timer = window.setTimeout(push, 15_000);
    }
  }

  const list = {
    state: () => state,
    items: () => file.items,
    on(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    start(backend: DriveListBackend) {
      api = backend;
    },
    /** Loads the list from Drive (at most once a minute unless forced). */
    async pull(force = false) {
      if (!api || dirty || (!force && Date.now() - lastPull < 60_000 && state.items)) return;
      lastPull = Date.now();
      try {
        const remote = clean(await api.load());
        file = state.items ? merge(file, remote) : { ...remote, items: opts.sort(remote.items) };
        emit({ items: file.items, error: false });
      } catch {
        emit({ error: !state.items });
      }
    },
    /** Shows a new list without saving it (an item that isn't worth saving yet). */
    show(items: T[]) {
      file = { ...file, items };
      emit({ items: file.items });
    },
    /** Replaces the list and saves it shortly. `deleted` adds removals, `undelete` forgets them. */
    commit(items: T[], change: { deleted?: string[]; undelete?: string[] } = {}) {
      const deleted = { ...file.deleted };
      for (const id of change.deleted ?? []) deleted[id] = Date.now();
      for (const id of change.undelete ?? []) delete deleted[id];
      file = { items, deleted };
      dirty = true;
      emit({ items: file.items });
      clearTimeout(timer);
      timer = window.setTimeout(push, 1200);
    },
    /** Saves right away (when a panel closes or the page is hidden). */
    flush() {
      if (!dirty) return;
      clearTimeout(timer);
      push();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') list.flush();
      else if (state.items) list.pull();
    });
  }

  return list;
}
