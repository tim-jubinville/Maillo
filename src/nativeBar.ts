// The iOS app's native toolbar (config.nativeBars): on phones, the reading ribbon becomes a real iOS toolbar at the
// bottom of the screen, in Liquid Glass. The page keeps deciding what the bar holds (the same items as the ribbon)
// and pushes it to Swift whenever it changes; taps and menu picks come back by id.
import { config } from './config';
import { t } from './i18n';
import type { BarAlign, NativeBarItem } from './native';
import { strip, type Item } from './nativeMenu';
import { openLabelSheet, openMoveSheet } from './nativeSheet';
import type { BarItem } from './ui/BarItems';
import type { ColorIconName } from './ui/ColorIcons';

declare const __NATIVE_BUILD__: boolean;

let native: typeof import('./native') | undefined;
let runs = new Map<string, () => void>();
let shown: { id: string; json: string } | null = null;
/** The bars the page wants, by id; the last one set is shown. */
const wanted = new Map<string, Item[]>();
/** Bars whose buttons sit at the right end instead of in the middle (the list's Compose, as in Mail). */
const aligns = new Map<string, BarAlign>();

if (__NATIVE_BUILD__ && config.nativeBars) {
  // Phones get a fixed, full-width top bar to go with the native toolbar (styles.css, :root.native-ui).
  document.documentElement.classList.add('native-ui');
  import('./native')
    .then((m) => {
      native = m;
      m.onNativeBar(
        (bar, item) => {
          if (shown?.id === bar) runs.get(item)?.();
        },
        (height) => document.documentElement.style.setProperty('--native-bar-h', `${height}px`)
      );
      flush();
    })
    .catch(() => undefined);
}

/** True in the iOS app with nativeBars on. */
export function nativeBarsOn(): boolean {
  return __NATIVE_BUILD__ && config.nativeBars;
}

export const SF_SYMBOL: Record<ColorIconName, string> = {
  attachments: 'paperclip',
  'ai-summarize': 'sparkles',
  'ai-proofread': 'text.badge.checkmark',
  'ai-draft': 'sparkles',
  action: 'flag',
  aside: 'square.stack',
  note: 'note.text',
  settings: 'gearshape',
  'cat-promo': 'tag',
  'cat-social': 'person.2',
  'cat-updates': 'bell',
  'cat-forums': 'bubble.left.and.bubble.right',
  home: 'house',
  reading: 'book',
  inbox: 'tray',
  starred: 'star',
  snoozed: 'clock',
  important: 'bookmark',
  sent: 'paperplane',
  scheduled: 'clock.badge',
  drafts: 'doc',
  all: 'tray.2',
  spam: 'xmark.octagon',
  trash: 'trash',
  mail: 'envelope',
  chat: 'bubble.left',
  meet: 'video',
  calendar: 'calendar',
  stickies: 'note',
  tasks: 'checklist',
  contacts: 'person.crop.circle',
  archive: 'archivebox',
  move: 'folder',
  label: 'tag',
  unread: 'envelope.badge',
  read: 'envelope.open',
  reply: 'arrowshape.turn.up.left',
  replyAll: 'arrowshape.turn.up.left.2',
  forward: 'arrowshape.turn.up.right',
  more: 'ellipsis.circle'
};

/** Symbols that have a filled form, for buttons shown pressed in (a conversation in a pile). */
const FILLED = new Set(['flag', 'square.stack', 'bookmark', 'star', 'tag', 'folder', 'trash', 'tray', 'envelope']);

/** How many buttons the bar shows before the rest go into "…". */
const MAX_BUTTONS = 4;

/**
 * A native toolbar from a ribbon's items: the most important ones as buttons, in the ribbon's order, the rest
 * in "…" with `extras` (the ribbon's own "…" entries). Move to and Label as open a sheet with search.
 */
export function nativeBarItems(items: BarItem[], ids: string[], labelIds: string[], extras: Item[], max = MAX_BUTTONS): Item[] {
  const toItem = (b: BarItem): Item => {
    const base = SF_SYMBOL[b.icon];
    const symbol = b.pressed && FILLED.has(base) ? `${base}.fill` : base;
    const it: Item = { id: b.id, title: b.label, symbol, checked: b.pressed || undefined, run: b.run };
    // Move to and Label as open a sheet with search (nativeSheet.ts).
    if (b.id === 'move') return { ...it, run: () => void openMoveSheet(ids, labelIds) };
    if (b.id === 'labels') return { ...it, run: () => void openLabelSheet(ids, labelIds) };
    return it;
  };
  const usable = items.filter((b) => b.run || b.id === 'move' || b.id === 'labels');
  const top = new Set([...usable].sort((a, b) => b.prio - a.prio).slice(0, max).map((b) => b.id));
  const buttons = usable.filter((b) => top.has(b.id)).map(toItem);
  const rest = usable.filter((b) => !top.has(b.id)).map(toItem);
  const more: Item[] = [...rest];
  if (extras.length) more.push({ id: 'extras', title: '', inline: true, children: extras });
  if (more.length) buttons.push({ id: 'more', title: t('act.more'), symbol: 'ellipsis', children: more });
  return buttons;
}

/**
 * Shows `items` as the native bar `id`, or takes that bar away with null. Sends to Swift only when something
 * changed, so calling it on every render is cheap.
 */
export function syncNativeBar(id: string, items: Item[] | null, align: BarAlign = 'center'): void {
  if (!nativeBarsOn()) return;
  if (items) wanted.set(id, items);
  else wanted.delete(id);
  if (items) aligns.set(id, align);
  else aligns.delete(id);
  scheduleFlush();
}

/*
 * Going from one screen to another swaps one bar for the next: the list's bar goes as a conversation opens, and the
 * conversation's comes once it has rendered (and back). Changes are gathered for a moment and sent as one, and a bar
 * leaving with nothing to replace it waits a little before the toolbar hides, so Swift gets a swap, which it animates
 * in place (Liquid Glass morphs between the two sets of buttons), rather than a fade out and back in.
 */
const SWAP_GRACE = 450;
let flushTimer: number | undefined;
let clearTimer: number | undefined;

function clearNow(): void {
  clearTimer = undefined;
  if (wanted.size) return;
  document.documentElement.classList.remove('native-bar');
  if (native && shown) {
    shown = null;
    document.documentElement.classList.remove('native-bar-trailing');
    native.nativeClearBar();
    document.documentElement.style.removeProperty('--native-bar-h');
  }
}

function scheduleFlush(): void {
  if (flushTimer !== undefined) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = undefined;
    flush();
  }, 0);
}

function flush(): void {
  if (wanted.size) {
    clearTimeout(clearTimer);
    clearTimer = undefined;
    document.documentElement.classList.add('native-bar');
  } else if (shown) {
    // Nothing wants a bar: wait a moment for the next screen's before hiding the toolbar.
    if (clearTimer === undefined) clearTimer = window.setTimeout(clearNow, SWAP_GRACE);
    return;
  } else {
    document.documentElement.classList.remove('native-bar');
  }
  if (!native) return;
  const last = [...wanted.entries()].pop();
  if (!last) {
    if (shown) {
      shown = null;
      document.documentElement.classList.remove('native-bar-trailing');
      native.nativeClearBar();
      document.documentElement.style.removeProperty('--native-bar-h');
    }
    return;
  }
  const [id, items] = last;
  const next = new Map<string, () => void>();
  const bar: NativeBarItem[] = items.map(({ run, children, ...rest }) => {
    if (run) next.set(rest.id, run);
    return {
      id: rest.id,
      title: rest.title,
      symbol: rest.symbol ?? 'circle',
      pressed: rest.checked,
      disabled: rest.disabled,
      menu: children ? strip(children, next) : undefined,
      kind: rest.kind
    };
  });
  runs = next;
  const json = JSON.stringify(bar);
  if (shown?.id === id && shown.json === json) return;
  shown = { id, json };
  const align = aligns.get(id) ?? 'center';
  // The list's bar (not a ribbon's): the piles stay, just above it (styles.css).
  document.documentElement.classList.toggle('native-bar-trailing', align !== 'center');
  native.nativeSetBar(id, bar, align);
}
