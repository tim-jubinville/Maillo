// The iOS app's context menu for a conversation (config.nativeMenus): pressing and holding a row opens the
// system's menu, with the row lifted, instead of selecting it. The menu is made here from the same actions as
// the ribbons and handed to Swift as plain data when a finger lands on a row, so it's ready by the time the press
// is long enough. Swift sends back the id of the item picked.
import { config } from './config';
import { t, type StringKey } from './i18n';
import { CATEGORY_LABEL, labelColor, SYSTEM_LABELS, type ThreadRow } from './model';
import type { NativeMenuItem } from './native';
import { getPrefs } from './prefs';
import { dismissNudgeUndo, rowNudge } from './catchup';
import { CATEGORIES } from './route';
import { actions, getState, inTrash as trashed, pileOf, PILES, toggleSelect } from './store';
import { openLabelSheet, openMoveSheet } from './nativeSheet';

declare const __NATIVE_BUILD__: boolean;

export interface Item extends Omit<NativeMenuItem, 'children'> {
  run?: () => void;
  /** Native bars only: see NativeBarItem.kind. */
  kind?: 'search' | 'space';
  children?: Item[];
}

let native: typeof import('./native') | undefined;
let armed: { id: string; runs: Map<string, () => void> } | null = null;

if (__NATIVE_BUILD__ && config.nativeMenus) {
  import('./native')
    .then((m) => {
      native = m;
      m.onNativeMenuPick((menu, item) => {
        if (armed?.id === menu) armed.runs.get(item)?.();
      });
    })
    .catch(() => undefined);
}

/** True when long press on a row opens the native menu (the iOS app, with nativeMenus on). */
export function nativeRowMenus(): boolean {
  return __NATIVE_BUILD__ && config.nativeMenus;
}

const PILE_SYMBOL = { aside: 'square.stack', action: 'flag' } as const;
const CAT_SYMBOL = { primary: 'tray', promotions: 'tag', social: 'person.2', updates: 'bell', forums: 'bubble.left.and.bubble.right' } as const;

/** The context menu of one conversation, following the same rules as its swipes and the ribbons. */
export function rowMenu(r: ThreadRow): Item[] {
  const id = [r.id];
  const has = (l: string) => r.labelIds.includes(l);
  const inTrash = trashed(r.labelIds);
  const inSpam = has('SPAM');
  const inInbox = has('INBOX');

  const acts: Item[] = [];
  if (inInbox) acts.push({ id: 'archive', title: t('act.archive'), symbol: 'archivebox', run: () => actions.archive(id) });
  else if (!inTrash && !inSpam) acts.push({ id: 'inbox', title: t('act.moveInbox'), symbol: 'tray.and.arrow.down', run: () => actions.moveToInbox(id) });
  acts.push(
    r.unread
      ? { id: 'read', title: t('act.markRead'), symbol: 'envelope.open', run: () => actions.read(id, true) }
      : { id: 'unread', title: t('act.markUnread'), symbol: 'envelope.badge', run: () => actions.read(id, false) },
    r.starred
      ? { id: 'unstar', title: t('list.unstar'), symbol: 'star.slash', run: () => actions.star(id, false) }
      : { id: 'star', title: t('list.star'), symbol: 'star', run: () => actions.star(id, true) }
  );

  const route = getState().route;
  if (route.view === 'mail' && rowNudge(r, route.folder) > 0)
    acts.push({ id: 'nudge-dismiss', title: t('list.nudgeDismiss'), symbol: 'bell.slash', run: () => dismissNudgeUndo(r) });

  const piles: Item[] = [];
  if (!inTrash && !inSpam) {
    const here = pileOf(r.labelIds);
    for (const p of PILES) {
      piles.push(
        here === p
          ? { id: `unpin-${p}`, title: t(`act.unpin.${p}` as StringKey), symbol: `${PILE_SYMBOL[p]}.fill`, checked: true, run: () => actions.unpin(id, true) }
          : { id: `pin-${p}`, title: t(`act.pin.${p}` as StringKey), symbol: PILE_SYMBOL[p], run: () => actions.pin(p, id) }
      );
    }
  }

  const hasLabels = labelItems(id, r.labelIds).length > 0;

  const menu: Item[] = [
    { id: 'select-section', title: '', inline: true, children: [{ id: 'select', title: t('act.select'), symbol: 'checkmark.circle', run: () => toggleSelect(r.id, true) }] },
    { id: 'acts', title: '', inline: true, children: acts }
  ];
  if (piles.length) menu.push({ id: 'piles', title: '', inline: true, children: piles });
  // They open a sheet with search (nativeSheet.ts) rather than a long submenu.
  const folders: Item[] = [{ id: 'move', title: t('act.moveTo'), symbol: 'folder', run: () => void openMoveSheet(id, r.labelIds) }];
  if (hasLabels) folders.push({ id: 'labels', title: t('act.labelAs'), symbol: 'tag', run: () => void openLabelSheet(id, r.labelIds) });
  menu.push({ id: 'folders', title: '', inline: true, children: folders });
  if (!inTrash) menu.push({ id: 'trash-section', title: '', inline: true, children: [{ id: 'trash', title: t('act.delete'), symbol: 'trash', destructive: true, run: () => actions.trash(id) }] });
  return menu;
}

function userLabels() {
  return getState().labels.filter((l) => l.type === 'user').sort((a, b) => a.name.localeCompare(b.name));
}

/** "Move to" as a native submenu: Inbox, folders and labels, the Inbox categories, Spam. */
export function moveItems(id: string[], labelIds: string[]): Item[] {
  const has = (l: string) => labelIds.includes(l);
  const inInbox = has('INBOX');
  const move: Item[] = [];
  if (!inInbox) move.push({ id: 'move:INBOX', title: t('nav.inbox'), symbol: 'tray', run: () => actions.moveToInbox(id) });
  for (const l of userLabels()) {
    if (SYSTEM_LABELS.has(l.id) || has(l.id)) continue;
    move.push({ id: `move:${l.id}`, title: l.name, symbol: 'circle.fill', color: labelColor(l), run: () => actions.moveTo(id, l.id) });
  }
  if (inInbox && getPrefs().tabs) {
    const current = CATEGORIES.find((c) => has(CATEGORY_LABEL[c])) ?? 'primary';
    const cats = CATEGORIES.filter((c) => c !== current).map((c) => ({
      id: `cat:${c}`,
      title: t(`cat.${c}` as StringKey),
      symbol: CAT_SYMBOL[c],
      run: () => actions.moveCategory(id, c)
    }));
    move.push({ id: 'cats', title: t('cat.label'), inline: true, children: cats });
  }
  if (!has('SPAM')) move.push({ id: 'move-spam', title: '', inline: true, children: [{ id: 'spam', title: t('nav.spam'), symbol: 'xmark.octagon', run: () => actions.spam(id) }] });
  return move;
}

/** "Label as" as a native submenu, with checkmarks on the labels the conversation has. */
export function labelItems(id: string[], labelIds: string[]): Item[] {
  return userLabels().map((l) => {
    const on = labelIds.includes(l.id);
    return { id: `label:${l.id}`, title: l.name, symbol: 'circle.fill', color: labelColor(l), checked: on, run: () => actions.label(id, on ? [] : [l.id], on ? [l.id] : []) };
  });
}

/** Splits the items into what Swift reads and the actions to run when one is picked. */
export function strip(items: Item[], runs: Map<string, () => void>): NativeMenuItem[] {
  return items.map(({ run, children, ...rest }) => {
    if (run) runs.set(rest.id, run);
    return children ? { ...rest, children: strip(children, runs) } : rest;
  });
}

/** Gets the row's menu ready in Swift: called as a finger lands on it. */
export function armRowMenu(row: HTMLElement, r: ThreadRow): void {
  if (!native) return;
  const runs = new Map<string, () => void>();
  const items = strip(rowMenu(r), runs);
  const b = row.getBoundingClientRect();
  armed = { id: `row:${r.id}`, runs };
  native.nativeArmMenu(armed.id, { x: b.left, y: b.top, width: b.width, height: b.height }, items);
}

export function disarmRowMenu(): void {
  native?.nativeDisarmMenu();
}
