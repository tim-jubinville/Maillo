import { useEffect, useRef } from 'preact/hooks';
import { SEND_COMMAND_EVENT, type NativeCommand } from '../commands';
import { t, type StringKey } from '../i18n';
import { openBarMenu } from './BarItems';
import { getPrefs } from '../prefs';
import { go, listHash, threadHash, type MailRoute } from '../route';
import { wsMode } from '../mobile';
import { isMac } from '../config';
import { escapeHtml, parseAddressList } from '../gmail/mime';
import { actions, closeThread, defaultReplyMode, getState, notesEnabled, pileOf, openCompose, openRow, setState, targetIds, toggleSelect, toggleSidebar, updateCompose, type AppState } from '../store';
import { Icon } from './Icon';
import { revealRow } from './ThreadList';

declare const __NATIVE_BUILD__: boolean;

export const SEARCH_KEY = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌘ K' : 'Ctrl + K';
/** Desktop web: ⌘K opens the command palette; ⌥⌘F (Ctrl+Alt+F), as in Apple Mail, or / goes to the search field. */
export const FIND_KEY = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent) ? '⌥⌘F' : 'Ctrl+Alt+F';
// The desktop web's keys (⌘K opens the command palette), in the Mac app too.
const wsKeys = () => wsMode() && (!__NATIVE_BUILD__ || isMac);

const map = (): [string, StringKey][] => [
  ['c', 'keys.compose'],
  ...(wsKeys() ? ([[SEARCH_KEY, 'keys.palette'], [`${FIND_KEY}  ·  /`, 'keys.search']] as [string, StringKey][]) : ([[SEARCH_KEY, 'keys.search']] as [string, StringKey][])),
  ['j', 'keys.next'],
  ['k', 'keys.prev'],
  ['o / Enter', 'keys.open'],
  ['u', 'keys.back'],
  ['e', 'keys.archive'],
  ['#', 'keys.delete'],
  ['!', 'keys.spam'],
  ['s', 'keys.star'],
  ['p', 'keys.pin.aside'],
  ['t', 'keys.pin.action'],
  ['n', 'keys.note'],
  ['x', 'keys.select'],
  ['v', 'keys.moveTo'],
  ['l', 'keys.labelAs'],
  ['r', 'keys.reply'],
  ['a', 'keys.replyAll'],
  ['f', 'keys.forward'],
  ['Shift + i', 'keys.read'],
  ['Shift + u', 'keys.unread'],
  ['g then i', 'keys.goInbox'],
  ['g then s', 'keys.goStarred'],
  ['g then t', 'keys.goSent'],
  ['g then d', 'keys.goDrafts'],
  ['g then a', 'keys.goAttachments'],
  ['Ctrl/⌘ + Enter', 'keys.send'],
  ['Esc', 'keys.close'],
  ['?', 'keys.help']
];

function typing(el: EventTarget | null) {
  const e = el as HTMLElement | null;
  // Keys inside an open menu belong to the menu (Enter picks the focused item).
  return !!e && (e.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.tagName) || !!e.closest?.('[role="menu"]'));
}

export function focusSearch() {
  setState({ showKeys: false, showPalette: false });
  const el = document.getElementById('mm-search') as HTMLInputElement | null;
  el?.focus();
  el?.select();
}

/** j and k (and ⌃⌘↓ ↑ in the app): the next or previous conversation, opened if one is open, otherwise focused. */
function moveBy(d: number) {
  const st = getState();
  const rows = st.list.rows;
  const cur = st.open?.id ?? st.focusId;
  const idx = rows.findIndex((x) => x.id === cur);
  const next = rows[Math.max(0, Math.min(rows.length - 1, (idx < 0 ? -1 : idx) + d))];
  if (!next) return;
  if (st.open) go(threadHash(st.route as MailRoute, next.id), true);
  else {
    setState({ focusId: next.id });
    revealRow(next.id);
  }
}

/** e: archive, or take an open pinned conversation off its pile. */
export function archiveNow() {
  const st = getState();
  const ids = targetIds();
  if (st.open && !st.selected.size && pileOf(st.open.labelIds)) actions.unpin(ids, false);
  else actions.archive(ids);
}

/** s: star, or unstar when the first target already is. */
export function toggleStar() {
  const ids = targetIds();
  const row = getState().list.rows.find((x) => x.id === ids[0]);
  actions.star(ids, !(row?.starred ?? false));
}

/** The open conversation's last message that isn't a draft: the one that r, a and f answer. */
export function lastMessage(st: AppState) {
  return st.open?.messages.filter((m) => !m.labelIds.includes('DRAFT')).at(-1);
}

/*
 * The iOS app's menu bar and ⌘ shortcuts (ios/App/App/MailloViewController.swift). The page tells the app which
 * commands apply right now; the app sends back the one chosen. Delete, Reply and Reply All are off while typing,
 * so ⌘⌫ and ⌘R keep their usual meaning in a field.
 */

function commandsNow(): NativeCommand[] {
  const st = getState();
  if (st.phase !== 'ready') return [];
  const focus = document.activeElement;
  const composing = !!st.compose && !st.compose.minimized && !st.compose.popout;
  const on: NativeCommand[] = [];
  if (!composing) on.push('compose');
  if (!(focus as HTMLElement | null)?.isContentEditable) on.push('search');
  if (composing) on.push('send');
  if (!composing && st.route.view !== 'settings') on.push('toggleSidebar');
  if (!composing && !typing(focus)) on.push('goInbox', 'goStarred', 'goSent', 'goDrafts', 'settings');
  if (!composing && !typing(focus) && st.route.view === 'mail') {
    if (lastMessage(st)) on.push('reply', 'replyAll');
    if (targetIds().length) on.push('delete', 'archive', 'unread', 'star');
    if (st.list.rows.length) on.push('nextThread', 'prevThread');
  }
  return on;
}

function runCommand(id: string) {
  const st = getState();
  if (st.phase !== 'ready') return;
  const last = lastMessage(st);
  switch (id) {
    case 'compose': openCompose(); break;
    case 'search':
      if (wsKeys()) setState({ showPalette: !st.showPalette, showKeys: false });
      else focusSearch();
      break;
    case 'reply': if (last) openCompose(defaultReplyMode(last), last); break;
    case 'replyAll': if (last) openCompose('replyAll', last); break;
    case 'delete': actions.trash(targetIds()); break;
    case 'send': window.dispatchEvent(new Event(SEND_COMMAND_EVENT)); break;
    case 'archive': archiveNow(); break;
    case 'unread': actions.read(targetIds(), false); break;
    case 'star': toggleStar(); break;
    case 'nextThread': moveBy(1); break;
    case 'prevThread': moveBy(-1); break;
    case 'toggleSidebar': toggleSidebar(); break;
    case 'goInbox': go('#/inbox'); break;
    case 'goStarred': go('#/starred'); break;
    case 'goSent': go('#/sent'); break;
    case 'goDrafts': go('#/drafts'); break;
    case 'settings': go('#/settings'); break;
  }
}

/**
 * A mailto: link opened with the app (on a Mac, once Maillo is the default email app): a new message with its
 * recipients, subject and body. Waits for sign-in when the link launched the app.
 */
function openMailto(raw: string, tries = 0) {
  if (getState().phase !== 'ready') {
    if (tries < 240) setTimeout(() => openMailto(raw, tries + 1), 500);
    return;
  }
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return;
  }
  if (u.protocol !== 'mailto:') return;
  const q = u.searchParams;
  const list = (s: string | null) => (s ? parseAddressList(s) : []);
  const body = q.get('body');
  const cc = list(q.get('cc'));
  const bcc = list(q.get('bcc'));
  openCompose('new', undefined, {
    to: list(decodeURIComponent(u.pathname)),
    cc,
    bcc,
    showCc: cc.length > 0 || bcc.length > 0,
    subject: q.get('subject') ?? ''
  });
  // The body goes above the signature.
  const c = getState().compose;
  if (body && c) updateCompose({ html: body.split(/\r?\n/).map((l) => `<div>${l ? escapeHtml(l) : '<br>'}</div>`).join('') + c.html });
}

let sentCommands: string | undefined;
let sendCommands: ((on: NativeCommand[]) => void) | undefined;

/** Tells the app which commands apply, when that changed. */
function syncCommands() {
  if (!sendCommands) return;
  const on = commandsNow();
  if (on.join() === sentCommands) return;
  sentCommands = on.join();
  sendCommands(on);
}

if (__NATIVE_BUILD__) {
  import('../native')
    .then((m) => {
      sendCommands = m.nativeSetCommands;
      m.onNativeCommand(runCommand);
      m.onMailto(openMailto);
      syncCommands();
    })
    .catch(() => undefined);
}

export function useShortcuts(s: AppState) {
  // The app's commands follow the state (after each render) and where the focus is.
  useEffect(() => {
    if (__NATIVE_BUILD__) syncCommands();
  });
  useEffect(() => {
    if (!__NATIVE_BUILD__) return;
    const later = () => setTimeout(syncCommands, 0);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    return () => {
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
    };
  }, []);
  const gPressed = useRef(0);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = getState();
      if (st.phase !== 'ready') return;
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k') {
        if ((e.target as HTMLElement | null)?.isContentEditable) return;
        e.preventDefault();
        // Desktop web: the command palette (Palette.tsx), which can also search. Elsewhere: the search field.
        if (wsKeys()) setState({ showPalette: !st.showPalette, showKeys: false });
        else focusSearch();
        return;
      }
      // ⌥⌘F / Ctrl+Alt+F: the search field. By key position, since ⌥ changes the character on a Mac.
      if (wsKeys() && (e.metaKey || e.ctrlKey) && e.altKey && !e.shiftKey && e.code === 'KeyF') {
        e.preventDefault();
        focusSearch();
        return;
      }
      if (st.showPalette) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') {
        if (st.showKeys) setState({ showKeys: false });
        else if (st.sheet) setState({ sheet: undefined });
        // Desktop web: Esc closes the conversation floating over the list, unless a menu, a field or a draft has focus.
        else if (wsMode() && st.route.view === 'mail' && st.route.thread && !typing(e.target) && !(st.compose && !st.compose.minimized) && !document.querySelector('.pop, .sugg')) closeThread();
        return;
      }
      if (!getPrefs().shortcuts || typing(e.target) || st.compose && !st.compose.minimized) return;
      const r = st.route;
      if (r.view !== 'mail') {
        if (e.key === '?') setState({ showKeys: true });
        return;
      }
      const cur = st.open?.id ?? st.focusId;
      const last = lastMessage(st);
      if (Date.now() - gPressed.current < 1200) {
        gPressed.current = 0;
        const dest = { i: '#/inbox', s: '#/starred', t: '#/sent', d: '#/drafts', a: '#/attachments' }[e.key];
        if (dest) {
          e.preventDefault();
          go(dest);
          return;
        }
      }
      const ids = targetIds();
      const handled = (() => {
        switch (e.key) {
          case 'g': gPressed.current = Date.now(); return true;
          case '/': if (!wsMode()) return false; focusSearch(); return true;
          case 'c': openCompose(); return true;
          case '?': setState({ showKeys: true }); return true;
          case 'j': moveBy(1); return true;
          case 'k': moveBy(-1); return true;
          case 'o':
          case 'Enter': if (cur && !st.open) openRow(cur); return !!cur;
          case 'u': if (st.open) closeThread(); else go(listHash(r)); return true;
          case 'e': archiveNow(); return true;
          case 'p':
          case 't': {
            const p = e.key === 'p' ? 'aside' : 'action';
            if (st.open && !st.selected.size && pileOf(st.open.labelIds) === p) actions.unpin(ids, true);
            else actions.pin(p, ids);
            return ids.length > 0;
          }
          case 'n':
            if (!notesEnabled || !st.open) return false;
            setState({ noteEditing: st.open.id });
            return true;
          case '#': actions.trash(ids); return true;
          case '!': actions.spam(ids); return true;
          case 's': toggleStar(); return true;
          case 'x': if (cur) toggleSelect(cur); return !!cur;
          case 'r': if (last) openCompose(defaultReplyMode(last), last); return !!last;
          case 'a': if (last) openCompose('replyAll', last); return !!last;
          case 'f': if (last) openCompose('forward', last); return !!last;
          case 'v':
          case 'l': {
            const label = t(e.key === 'v' ? 'act.moveTo' : 'act.labelAs');
            if (st.open) return openBarMenu('thread', label);
            return st.selected.size > 0 && openBarMenu('bulk', label);
          }
          case 'I': actions.read(ids, true); return true;
          case 'U': actions.read(ids, false); return true;
          default: return false;
        }
      })();
      if (handled) e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [s.phase]);
}

export function KeyHelp() {
  return (
    <div class="scrim" onClick={() => setState({ showKeys: false })}>
      <div class="dialog" role="dialog" aria-modal="true" aria-label={t('keys.title')} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <Icon name="keyboard" style={{ color: 'var(--c-trash)' }} />
          <h2 style={{ margin: 0, fontSize: 'calc(20px * var(--ts, 1))', fontWeight: 800, flex: 1 }}>{t('keys.title')}</h2>
          <button class="ib" aria-label={t('misc.close')} onClick={() => setState({ showKeys: false })} autoFocus>
            <Icon name="x" />
          </button>
        </div>
        <KeyList />
      </div>
    </div>
  );
}

export function KeyList() {
  return (
    <div class="keys">
      {map().map(([k, label]) => (
        <div>
          <span>{t(label)}</span>
          <span class="kbd">{k}</span>
        </div>
      ))}
    </div>
  );
}
