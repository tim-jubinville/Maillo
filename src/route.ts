export type Folder =
  | 'inbox'
  | 'starred'
  | 'snoozed'
  | 'important'
  | 'sent'
  | 'scheduled'
  | 'drafts'
  | 'all'
  | 'spam'
  | 'trash';

export type Category = 'primary' | 'promotions' | 'social' | 'updates' | 'forums';

export const FOLDERS: Folder[] = ['inbox', 'starred', 'snoozed', 'important', 'sent', 'scheduled', 'drafts', 'all', 'spam', 'trash'];
export const CATEGORIES: Category[] = ['primary', 'promotions', 'social', 'updates', 'forums'];

export type SettingsSection = 'general' | 'appearance' | 'notifications' | 'app' | 'labels' | 'filters' | 'snippets' | 'reading' | 'accounts' | 'vacation' | 'forwarding' | 'shortcuts' | 'updates' | 'ai' | 'about';
export const SETTINGS_SECTIONS: SettingsSection[] = ['general', 'appearance', 'notifications', 'app', 'labels', 'filters', 'snippets', 'reading', 'accounts', 'vacation', 'forwarding', 'shortcuts', 'updates', 'ai', 'about'];

/** Views: lists Maillo picks out of the Inbox or Sent mail (model.ts, belongsInList). */
export type SmartView = 'reply' | 'waiting' | 'people';
export const SMART_VIEWS: SmartView[] = ['reply', 'waiting', 'people'];

export interface MailRoute {
  view: 'mail';
  folder?: Folder;
  smart?: SmartView;
  label?: string;
  category: Category;
  q?: string;
  thread?: string;
}

export interface SettingsRoute {
  view: 'settings';
  section: SettingsSection;
  /** #/settings with no section: phones show the list of sections, wider screens the first one. */
  index?: boolean;
}

/** Home: the recap of what came in since the last visit. */
export interface HomeRoute {
  view: 'home';
}

/** Reading: the feed of newsletters you chose. */
export interface ReadingRoute {
  view: 'reading';
}


/** Attachments: every file across your mail, searchable. */
export interface AttachmentsRoute {
  view: 'attachments';
}

export type Route = MailRoute | SettingsRoute | HomeRoute | AttachmentsRoute | ReadingRoute;

/** A malformed escape (a stray "%" in a link) must not stop Maillo from starting. */
function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Gmail's conversation ids (and the demo's): anything else in the address is ignored, never sent to Google. */
const THREAD_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function parseHash(hash = location.hash): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').map(decode);
  // The conversation marker follows the list part: #/inbox/t/…, #/inbox/social/t/…, #/label/X/t/…, #/search/q/t/…
  const fixed = parts[0] === 'label' || parts[0] === 'search' || parts[0] === 'view';
  const tIdx = !fixed && parts[1] === 't' ? 1 : parts[2] === 't' ? 2 : -1;
  const id = tIdx >= 0 ? parts[tIdx + 1] : undefined;
  const thread = id && THREAD_ID.test(id) ? id : undefined;
  const head = tIdx >= 0 ? parts.slice(0, tIdx) : parts;
  const [a, b] = head;
  if (a === 'settings') {
    const known = (SETTINGS_SECTIONS as string[]).includes(b);
    return { view: 'settings', section: known ? (b as SettingsSection) : 'general', ...(known ? {} : { index: true }) };
  }
  if (a === 'home') return { view: 'home' };
  if (a === 'reading') return { view: 'reading' };
  if (a === 'attachments') return { view: 'attachments' };
  if (a === 'view' && (SMART_VIEWS as string[]).includes(b)) return { view: 'mail', smart: b as SmartView, category: 'primary', thread };
  if (a === 'label' && b) return { view: 'mail', label: b, category: 'primary', thread };
  if (a === 'search' && b !== undefined) return { view: 'mail', q: b, category: 'primary', thread };
  const folder = (FOLDERS as string[]).includes(a) ? (a as Folder) : 'inbox';
  const category = folder === 'inbox' && (CATEGORIES as string[]).includes(b) ? (b as Category) : 'primary';
  return { view: 'mail', folder, category, thread };
}

export function listHash(r: Route): string {
  if (r.view === 'settings') return r.index ? '#/settings' : `#/settings/${r.section}`;
  if (r.view === 'home') return '#/home';
  if (r.view === 'reading') return '#/reading';
  if (r.view === 'attachments') return '#/attachments';
  if (r.q !== undefined) return `#/search/${encodeURIComponent(r.q)}`;
  if (r.label) return `#/label/${encodeURIComponent(r.label)}`;
  if (r.smart) return `#/view/${r.smart}`;
  const f = r.folder ?? 'inbox';
  return f === 'inbox' && r.category !== 'primary' ? `#/inbox/${r.category}` : `#/${f}`;
}

export function threadHash(r: MailRoute, id: string): string {
  return `${listHash(r)}/t/${encodeURIComponent(id)}`;
}

export function go(hash: string, replace = false) {
  if (location.hash === hash) return;
  if (replace) history.replaceState(null, '', hash);
  else location.hash = hash;
  if (replace) window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export function sameList(a: Route, b: Route): boolean {
  return listHash(a) === listHash(b);
}
