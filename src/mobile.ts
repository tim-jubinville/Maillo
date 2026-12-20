import { useEffect, useState } from 'preact/hooks';
import { getPrefs } from './prefs';
import { isStandalone } from './pwa';
import { isMac, isNative, macNoTitlebar } from './config';

export type Layout = 'phone' | 'tablet' | 'desktop';

/**
 * The three layouts, from the window's width and how it's used:
 * - phone: up to 700px (phones, Slide Over, a narrow iPad window): one column, the mailboxes in a drawer, side apps as sheets;
 * - tablet: up to 900px, or any width on a touch screen with no trackpad or mouse (an iPad on its own):
 *   the mailboxes in a drawer, the side apps over the reading pane, touch-sized targets;
 * - desktop: everything else.
 * styles.css keys the phone layout off the same 700px query, and the tablet layout off data-layout on <html>.
 */
const PHONE = '(max-width: 700px)';
const TABLET = '(max-width: 900px)';
/** From this width a tablet always shows the list and the conversation side by side. */
const SPLIT = '(min-width: 768px)';
/** From this width a tablet keeps the mailboxes as a third column (sidebar, list, conversation), like iPad Mail. */
const DOCK = '(min-width: 1080px)';

const media = (q: string) => (typeof matchMedia === 'function' ? matchMedia(q) : undefined);
const mq = {
  phone: media(PHONE),
  tablet: media(TABLET),
  split: media(SPLIT),
  dock: media(DOCK),
  coarse: media('(pointer: coarse)'),
  fine: media('(any-pointer: fine)')
};

export function layout(): Layout {
  if (mq.phone?.matches) return 'phone';
  if (mq.tablet?.matches || (mq.coarse?.matches && !mq.fine?.matches)) return 'tablet';
  return 'desktop';
}

/** Phones and other narrow windows: the single-column layout. */
export function isNarrow(): boolean {
  return layout() === 'phone';
}

/** The reading pane as shown: a tablet wide enough for two columns always splits, whatever the setting. */
export function paneMode(): 'right' | 'off' {
  // The iOS app on an iPad always shows three panes, like Mail.
  return ipadNative() || (layout() === 'tablet' && mq.split?.matches) ? 'right' : getPrefs().pane;
}

/**
 * A tablet wide enough for three columns (an iPad in landscape, or a 13-inch one either way): the mailboxes stay
 * beside the list instead of in a drawer. The menu button (or ⌃⌘S) hides and shows them, and that's remembered
 * (prefs.sidebarCollapsed, as on desktops). styles.css keys this off data-dock on <html>.
 */
export function sidebarDocked(): boolean {
  return layout() === 'tablet' && !!mq.dock?.matches;
}

/** Whether the menu button hides and shows the sidebar in place (desktops, wide tablets) rather than as a drawer. */
export function sidebarInPlace(): boolean {
  return layout() === 'desktop' || sidebarDocked();
}

/**
 * The iOS app on an iPad (any layout but phone: with a trackpad or keyboard an iPad gets the desktop layout), with
 * nativeHeader on: laid out like Mail on iPadOS (styles.css, :root.ipad-native): no app rail, a full-height
 * sidebar, the list and the conversation edge to edge, and a plain bar over them.
 */
export function ipadNative(): boolean {
  return isNative && !isMac && layout() !== 'phone';
}

/**
 * The web app on a desktop gets the Workspace look (workspace.css, :root.ws): a colour mesh behind frosted glass
 * panels, the mailboxes with search and the side apps in one sidebar, a full-width list, and conversations in a
 * floating panel over it. The Mac app does too; the iPhone and iPad app and narrower windows keep their own layouts.
 */
export function wsMode(): boolean {
  return (!isNative || isMac) && layout() === 'desktop';
}

function markLayout() {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('ws', wsMode());
  document.documentElement.dataset.layout = layout();
  document.documentElement.toggleAttribute('data-dock', sidebarDocked());
  document.documentElement.classList.toggle('ipad-native', ipadNative());
  document.documentElement.classList.toggle('mac-titlebar', macNoTitlebar);
}

const listeners = new Set<() => void>();
function layoutChanged() {
  markLayout();
  for (const fn of listeners) fn();
}
for (const m of Object.values(mq)) m?.addEventListener('change', layoutChanged);
markLayout();

/** Re-renders when the layout or the tablet's two-column width changes. */
function useLayoutChanges() {
  const [, tick] = useState(0);
  useEffect(() => {
    const on = () => tick((n) => n + 1);
    listeners.add(on);
    return () => void listeners.delete(on);
  }, []);
}

export function useLayout(): Layout {
  useLayoutChanges();
  return layout();
}

export function useNarrow(): boolean {
  useLayoutChanges();
  return isNarrow();
}

function appEl() {
  return document.querySelector<HTMLElement>('.app');
}

function setHeaderHidden(hidden: boolean) {
  appEl()?.classList.toggle('head-hidden', hidden);
}

/**
 * Phone behaviours that don't belong to one component:
 * - the header slides away while scrolling down a list or conversation, and comes back when scrolling up;
 * - the visible area above the on-screen keyboard is kept in --vvh / --vvt, so compose fits above it (phones and tablets).
 */
export function initMobile() {
  const last = new WeakMap<EventTarget, number>();
  document.addEventListener(
    'scroll',
    (e) => {
      const el = e.target as HTMLElement;
      if (!isNarrow() || !(el instanceof HTMLElement) || !el.matches('.readscroll, .rows')) return;
      const y = el.scrollTop;
      const prev = last.get(el) ?? y;
      last.set(el, y);
      if (y < 40) setHeaderHidden(false);
      else if (y - prev > 6) setHeaderHidden(true);
      else if (prev - y > 6) setHeaderHidden(false);
    },
    { capture: true, passive: true }
  );
  window.addEventListener('hashchange', () => setHeaderHidden(false));
  listeners.add(() => setHeaderHidden(false));

  const vv = window.visualViewport;
  if (vv) {
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty('--vvh', `${vv.height}px`);
      root.style.setProperty('--vvt', `${vv.offsetTop}px`);
      const kb = window.innerHeight - vv.height > 120;
      appEl()?.classList.toggle('kb-open', kb && layout() !== 'desktop');
      // Keep the field being typed in visible once the keyboard is up.
      const a = document.activeElement as HTMLElement | null;
      if (kb && a?.closest('.quick')) a.scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    update();
  }
}

/* Swiping between conversations. */

type SwipeHandler = (dir: 1 | -1) => void;
let swipeHandler: SwipeHandler | null = null;
let swipeDir: 1 | -1 | 0 = 0;

/** The reading view registers what a sideways swipe does: 1 is the next (older) conversation, -1 the previous one. */
export function setSwipeHandler(h: SwipeHandler | null) {
  swipeHandler = h;
}

/** Direction of the swipe that opened the current conversation, once, for its slide-in. */
export function takeSwipeDir(): 1 | -1 | 0 {
  const d = swipeDir;
  swipeDir = 0;
  return d;
}

function scrollsSideways(target: EventTarget | null, doc: Document): boolean {
  const root = doc.documentElement;
  if (root.scrollWidth > root.clientWidth + 1 && doc !== document) return true;
  for (let el = target instanceof Element ? target : null; el && el !== doc.body; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const o = getComputedStyle(el).overflowX;
      if (o === 'auto' || o === 'scroll') return true;
    }
  }
  return false;
}

/* Swiping back to the list from the screen's left edge, following the finger like the native Mail app. */

const EDGE = 28;
let backHandler: (() => void) | null = null;
let backSwipedAt = -1e9;

/** The reading view registers what going back does. */
export function setBackHandler(h: (() => void) | null) {
  backHandler = h;
}

/** Whether the last close came from the back swipe, which has already moved the page (no second slide). */
export function justSwipedBack(): boolean {
  return performance.now() - backSwipedAt < 800;
}

/**
 * Only where nothing else owns the edge: the iOS app and an installed web app. A browser tab has its own back
 * gesture (Safari's edge swipe, Android's system back), which already goes back through the same history.
 */
export function ownsEdge(): boolean {
  return isNarrow() && isStandalone() && !/android/i.test(navigator.userAgent);
}

/** Follows a drag from the left edge, moving the conversation with the finger; past a third of the way (or flicked), it goes back. */
function edgeDrag(startX: number, startY: number) {
  const col = document.querySelector<HTMLElement>('.card.reading .readcol');
  if (!col || !backHandler) return null;
  let mode: 'pending' | 'drag' | 'off' = 'pending';
  let dx = 0;
  let lastX = startX;
  let lastT = performance.now();
  let speed = 0;
  const width = col.getBoundingClientRect().width || window.innerWidth;
  // The list waits under the conversation (App.tsx, .listcol.under) and slides out from a little to the left as it goes, as in iOS.
  const card = col.closest<HTMLElement>('.card');
  const set = (x: number) => {
    col.style.setProperty('transform', `translate3d(${x}px, 0, 0)`);
    card?.style.setProperty('--back-p', `${Math.min(1, x / width)}`);
  };
  return {
    move(e: TouchEvent) {
      const p = e.touches[0];
      if (!p || mode === 'off') return;
      const mx = p.screenX - startX;
      const my = p.screenY - startY;
      if (mode === 'pending') {
        if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
        // Mostly sideways and to the right: it's the back swipe. Anything else is scrolling.
        if (mx <= 0 || Math.abs(my) > Math.abs(mx)) {
          mode = 'off';
          return;
        }
        mode = 'drag';
        col.classList.add('back-drag');
      }
      e.preventDefault();
      const now = performance.now();
      speed = (p.screenX - lastX) / Math.max(1, now - lastT);
      lastX = p.screenX;
      lastT = now;
      dx = Math.max(0, mx);
      set(dx);
    },
    end(cancelled: boolean) {
      if (mode !== 'drag') return;
      const go = !cancelled && (dx > width / 3 || (speed > 0.45 && dx > 40));
      col.classList.remove('back-drag');
      col.classList.add('back-settle');
      set(go ? width : 0);
      const finish = () => {
        col.classList.remove('back-settle');
        if (!go) {
          col.style.removeProperty('transform');
          card?.style.removeProperty('--back-p');
        }
      };
      col.addEventListener('transitionend', finish, { once: true });
      window.setTimeout(finish, 320);
      if (!go) return;
      window.setTimeout(() => {
        backSwipedAt = performance.now();
        // The list comes out from under the page that just left.
        const root = document.documentElement;
        // With the list already showing underneath, it just stays; otherwise it comes out from under the page.
        const under = !!card?.querySelector('.listcol.under');
        if (!under) {
          root.dataset.swipedBack = '';
          window.setTimeout(() => delete root.dataset.swipedBack, 400);
        }
        backHandler?.();
        card?.style.removeProperty('--back-p');
      }, 200);
    }
  };
}

/**
 * iOS app with nativeHeader, phones: a drag from the left edge of a list slides the list away to show the Mailboxes
 * page under it, like going back in Mail (App.tsx, Sidebar; styles.css, --mbx-p). `canStart` says whether a list is
 * showing with nothing over it; `open` opens the page. Returns the cleanup.
 */
export function bindMailboxReveal(canStart: () => boolean, open: () => void): () => void {
  let drag: { x: number; y: number; mode: 'pending' | 'drag' | 'off'; dx: number; lastX: number; lastT: number; speed: number } | null = null;
  const app = () => document.querySelector<HTMLElement>('.app');
  const down = (e: TouchEvent) => {
    const p = e.touches[0];
    drag = e.touches.length === 1 && p.screenX <= EDGE && ownsEdge() && canStart()
      ? { x: p.screenX, y: p.screenY, mode: 'pending', dx: 0, lastX: p.screenX, lastT: performance.now(), speed: 0 }
      : null;
  };
  const move = (e: TouchEvent) => {
    const p = e.touches[0];
    const el = app();
    if (!drag || !p || !el || drag.mode === 'off') return;
    const mx = p.screenX - drag.x;
    const my = p.screenY - drag.y;
    if (drag.mode === 'pending') {
      if (Math.abs(mx) < 8 && Math.abs(my) < 8) return;
      if (mx <= 0 || Math.abs(my) > Math.abs(mx)) {
        drag.mode = 'off';
        return;
      }
      drag.mode = 'drag';
      el.classList.add('mbx-drag');
    }
    e.preventDefault();
    const now = performance.now();
    drag.speed = (p.screenX - drag.lastX) / Math.max(1, now - drag.lastT);
    drag.lastX = p.screenX;
    drag.lastT = now;
    drag.dx = Math.max(0, mx);
    el.style.setProperty('--mbx-p', `${Math.min(1, drag.dx / window.innerWidth)}`);
  };
  const end = (cancelled: boolean) => {
    const el = app();
    const d = drag;
    drag = null;
    if (!d || d.mode !== 'drag' || !el) return;
    const go = !cancelled && (d.dx > window.innerWidth / 3 || (d.speed > 0.45 && d.dx > 40));
    // From where the finger left it, the page settles open or slides back away (the class's transition).
    el.classList.remove('mbx-drag');
    // The transforms stay while it settles (styles.css, .mbx-anim).
    el.classList.add('mbx-anim');
    window.setTimeout(() => el.classList.remove('mbx-anim'), 480);
    if (go) el.classList.add('mbx-open');
    el.style.removeProperty('--mbx-p');
    if (go) open();
  };
  const up = () => end(false);
  const cancel = () => end(true);
  document.addEventListener('touchstart', down, { passive: true });
  document.addEventListener('touchmove', move, { passive: false });
  document.addEventListener('touchend', up, { passive: true });
  document.addEventListener('touchcancel', cancel, { passive: true });
  return () => {
    document.removeEventListener('touchstart', down);
    document.removeEventListener('touchmove', move);
    document.removeEventListener('touchend', up);
    document.removeEventListener('touchcancel', cancel);
  };
}

/** Listens for quick sideways swipes on an element or a message frame's document. Returns the cleanup. */
export function bindSwipe(target: HTMLElement | Document): () => void {
  // A message frame's document belongs to the frame's window, so check the node type rather than instanceof.
  const doc = target.nodeType === Node.DOCUMENT_NODE ? (target as Document) : (target as HTMLElement).ownerDocument;
  let start: { x: number; y: number; t: number } | null = null;
  let back: ReturnType<typeof edgeDrag> = null;
  const down = (e: TouchEvent) => {
    const p = e.touches[0];
    // screenX: the same for the page and for a message frame.
    back = e.touches.length === 1 && p.screenX <= EDGE && ownsEdge() ? edgeDrag(p.screenX, p.screenY) : null;
    // Leave the screen edge to the back gesture, and wide content to its own scrolling.
    start = e.touches.length === 1 && p.screenX > 24 && !scrollsSideways(e.target, doc) ? { x: p.clientX, y: p.clientY, t: Date.now() } : null;
  };
  const move = (e: TouchEvent) => back?.move(e);
  const cancel = () => {
    back?.end(true);
    back = null;
  };
  const up = (e: TouchEvent) => {
    back?.end(false);
    back = null;
    if (!start || !swipeHandler || !isNarrow()) return;
    const p = e.changedTouches[0];
    const dx = p.clientX - start.x;
    const dy = p.clientY - start.y;
    const fast = Date.now() - start.t < 600;
    start = null;
    if (fast && Math.abs(dx) > 70 && Math.abs(dx) > Math.abs(dy) * 2) {
      const dir = dx < 0 ? 1 : -1;
      swipeDir = dir;
      swipeHandler(dir);
    }
  };
  target.addEventListener('touchstart', down as EventListener, { passive: true });
  // Not passive: once the back swipe has the finger, the page mustn't scroll as well.
  target.addEventListener('touchmove', move as EventListener, { passive: false });
  target.addEventListener('touchend', up as EventListener, { passive: true });
  target.addEventListener('touchcancel', cancel, { passive: true });
  return () => {
    target.removeEventListener('touchstart', down as EventListener);
    target.removeEventListener('touchmove', move as EventListener);
    target.removeEventListener('touchend', up as EventListener);
    target.removeEventListener('touchcancel', cancel);
  };
}
