import type { Sticky, StickiesFile, StickyColor } from './gmail/types';
import { driveList, newId } from './driveList';

// Stickies live in one JSON file in Drive's hidden app folder (features.stickies), next to
// the synced settings and conversation notes. Saving and merging are in driveList.ts.

export const STICKY_COLORS: StickyColor[] = ['yellow', 'orange', 'pink', 'purple', 'blue', 'green', 'grey'];
const LAST_COLOR = 'maillo.stickyColor';

type Backend = {
  loadStickies(): Promise<StickiesFile | null>;
  saveStickies(f: StickiesFile): Promise<void>;
};

export type StickiesState = { stickies: Sticky[] | null; error: boolean; saving: boolean };

const sorted = (list: Sticky[]) => [...list].sort((a, b) => b.created - a.created);

const list = driveList<Sticky>({
  key: 'stickies',
  sort: sorted,
  clean: (s) =>
    typeof s.text !== 'string'
      ? null
      : {
          id: s.id as string,
          text: s.text,
          color: STICKY_COLORS.includes(s.color as StickyColor) ? (s.color as StickyColor) : 'yellow',
          created: Number(s.created) || 0,
          updated: Number(s.updated) || 0
        }
});

export function stickiesState(): StickiesState {
  const st = list.state();
  return { stickies: st.items, error: st.error, saving: st.saving };
}

export const onStickies = list.on;
export const pullStickies = list.pull;
/** Saves right away (when the panel closes or the page is hidden). */
export const flushStickies = list.flush;

export function startStickies(backend: Backend) {
  list.start({ load: () => backend.loadStickies(), save: (f) => backend.saveStickies(f as StickiesFile) });
}

export function lastStickyColor(): StickyColor {
  const c = localStorage.getItem(LAST_COLOR) as StickyColor | null;
  return c && STICKY_COLORS.includes(c) ? c : 'yellow';
}

export function addSticky(color = lastStickyColor()): Sticky {
  const now = Date.now();
  const s: Sticky = { id: newId(), text: '', color, created: now, updated: now };
  // An empty sticky isn't saved until something is written on it.
  list.show([s, ...list.items()]);
  return s;
}

export function updateSticky(id: string, patch: Partial<Pick<Sticky, 'text' | 'color'>>) {
  if (patch.color) localStorage.setItem(LAST_COLOR, patch.color);
  list.commit(list.items().map((s) => (s.id === id ? { ...s, ...patch, updated: Date.now() } : s)));
}

export function removeSticky(id: string) {
  list.commit(list.items().filter((s) => s.id !== id), { deleted: [id] });
}

/** Drops a sticky that was never written on, without remembering it as deleted. */
export function discardEmpty(id: string) {
  const s = list.items().find((x) => x.id === id);
  if (!s || s.text.trim()) return;
  // One that was saved before being emptied is deleted properly, so Drive's copy goes too.
  if (s.updated > s.created) return removeSticky(id);
  list.show(list.items().filter((x) => x.id !== id));
}

/** Puts back a sticky that was just deleted (Undo). */
export function restoreSticky(s: Sticky) {
  list.commit(sorted([{ ...s, updated: Date.now() }, ...list.items().filter((x) => x.id !== s.id)]), { undelete: [s.id] });
}
