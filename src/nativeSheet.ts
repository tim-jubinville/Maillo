// The iOS app's Move to and Label as (with nativeBars or nativeMenus): a native sheet that rests at half height and
// drags up to full, with a search field, like the Mail app's Move sheet, instead of a long submenu. The list is made
// from the same items as the submenus (nativeMenu.ts); Swift shows it (MailloNativePlugin.pickSheet).
import { t } from './i18n';
import { labelItems, moveItems, strip } from './nativeMenu';
import { actions } from './store';

/** Move to: one tap moves the conversations and closes the sheet. */
export async function openMoveSheet(ids: string[], labelIds: string[]): Promise<void> {
  const { nativePickSheet } = await import('./native');
  const runs = new Map<string, () => void>();
  const items = strip(moveItems(ids, labelIds), runs);
  const picked = await nativePickSheet(t('act.moveTo'), items, false);
  if (picked?.[0]) runs.get(picked[0])?.();
}

/** Label as: tick and untick labels, then Done adds and removes the difference in one go. */
export async function openLabelSheet(ids: string[], labelIds: string[]): Promise<void> {
  const { nativePickSheet } = await import('./native');
  const items = strip(labelItems(ids, labelIds), new Map());
  const picked = await nativePickSheet(t('act.labelAs'), items, true);
  if (!picked) return;
  const before = new Set(items.filter((i) => i.checked).map((i) => i.id));
  const after = new Set(picked);
  const label = (id: string) => id.replace(/^label:/, '');
  const add = [...after].filter((id) => !before.has(id)).map(label);
  const remove = [...before].filter((id) => !after.has(id)).map(label);
  if (add.length || remove.length) actions.label(ids, add, remove);
}
