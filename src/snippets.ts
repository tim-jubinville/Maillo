import type { Snippet, SnippetsFile } from './gmail/types';
import { driveList, newId } from './driveList';

// Snippets (saved replies) live in maillo-snippets.json in Drive's hidden app folder
// (features.snippets), synced and merged the same way as Stickies. Typing ";" in a message
// opens the picker (src/ui/SnippetPicker.tsx).

type Backend = {
  loadSnippets(): Promise<SnippetsFile | null>;
  saveSnippets(f: SnippetsFile): Promise<void>;
};

const byName = (list: Snippet[]) => [...list].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));

const list = driveList<Snippet>({
  key: 'snippets',
  sort: byName,
  clean: (s) =>
    typeof s.name !== 'string' || typeof s.text !== 'string'
      ? null
      : { id: s.id as string, name: s.name, text: s.text, created: Number(s.created) || 0, updated: Number(s.updated) || 0 }
});

export const snippetsState = list.state;
export const onSnippets = list.on;
export const pullSnippets = list.pull;
export const flushSnippets = list.flush;

export function startSnippets(backend: Backend) {
  list.start({ load: () => backend.loadSnippets(), save: (f) => backend.saveSnippets(f as SnippetsFile) });
}

export function addSnippet(name: string, text: string): Snippet {
  const now = Date.now();
  const s: Snippet = { id: newId(), name: name.trim(), text, created: now, updated: now };
  list.commit(byName([...list.items(), s]));
  return s;
}

export function updateSnippet(id: string, patch: Partial<Pick<Snippet, 'name' | 'text'>>) {
  list.commit(byName(list.items().map((s) => (s.id === id ? { ...s, ...patch, updated: Date.now() } : s))));
}

export function removeSnippet(id: string) {
  list.commit(list.items().filter((s) => s.id !== id), { deleted: [id] });
}

/** Puts back a snippet that was just deleted (Undo). */
export function restoreSnippet(s: Snippet) {
  list.commit(byName([...list.items().filter((x) => x.id !== s.id), { ...s, updated: Date.now() }]), { undelete: [s.id] });
}

const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Snippets matching what was typed after ";": names starting with it first, then names containing it, then text. */
export function matchSnippets(all: Snippet[], query: string): Snippet[] {
  const q = fold(query.trim());
  if (!q) return all;
  const rank = (s: Snippet) => {
    const n = fold(s.name);
    if (n.startsWith(q)) return 0;
    if (n.split(/[\s\-_/]+/).some((w) => w.startsWith(q))) return 1;
    if (n.includes(q)) return 2;
    if (fold(s.text).includes(q)) return 3;
    return -1;
  };
  return all
    .map((s) => [s, rank(s)] as const)
    .filter(([, r]) => r >= 0)
    .sort((a, b) => a[1] - b[1])
    .map(([s]) => s);
}

/** The HTML a snippet inserts: its text, escaped, with line breaks kept. */
export function snippetHtml(text: string) {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/\n/g, '<br>');
}
