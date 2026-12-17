// The iOS app's Move to and Label as (with nativeBars or nativeMenus): a native sheet that rests at half height and
// drags up to full, with a search field, like the Mail app's Move sheet, instead of a long submenu. The list is made
// from the same items as the submenus (nativeMenu.ts); Swift shows it (MailloNativePlugin.pickSheet).
import { t } from './i18n';
import { labelItems, moveItems, strip, type Item } from './nativeMenu';
import { actions } from './store';
import { cachedSuggestions, senderOf, suggestFolders } from './suggest';

/** Move to: one tap moves the conversations and closes the sheet. */
export async function openMoveSheet(ids: string[], labelIds: string[]): Promise<void> {
  const { nativePickSheet } = await import('./native');
  const runs = new Map<string, () => void>();
  const all = moveItems(ids, labelIds);
  // Suggested folders for this sender lead the sheet, taken out of the list below so search doesn't show them twice.
  // Known ones show at once; a first lookup gets a moment, and the sheet opens without it if Gmail is slow.
  const sender = senderOf(ids);
  let sugg = cachedSuggestions(sender, labelIds);
  const asked = suggestFolders(sender, labelIds);
  const quick = await Promise.race([asked, new Promise<null>((r) => setTimeout(() => r(null), 400))]);
  if (quick) sugg = quick;
  const top = sugg.map((id) => all.find((i) => i.id === `move:${id}`)).filter((i): i is Item => !!i);
  const rest = all.filter((i) => !top.includes(i));
  const list: Item[] = top.length ? [{ id: 'suggested', title: t('act.suggested'), inline: true, children: top }, ...rest] : all;
  const items = strip(list, runs);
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
