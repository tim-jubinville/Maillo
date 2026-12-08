import { useEffect, useState } from 'preact/hooks';
import { isStandalone } from './pwa';

/** Phones and other narrow screens: the same breakpoint as the single-column layout in styles.css. */
const NARROW = '(max-width: 900px)';
const mq = typeof matchMedia === 'function' ? matchMedia(NARROW) : undefined;

export function isNarrow(): boolean {
  return !!mq?.matches;
}

export function useNarrow(): boolean {
  const [narrow, setNarrow] = useState(isNarrow());
  useEffect(() => {
    if (!mq) return;
    const on = () => setNarrow(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return narrow;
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
 * - the visible area above the on-screen keyboard is kept in --vvh / --vvt, so full-screen compose fits above it.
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
  mq?.addEventListener('change', () => setHeaderHidden(false));

  const vv = window.visualViewport;
  if (vv) {
    const root = document.documentElement;
    const update = () => {
      root.style.setProperty('--vvh', `${vv.height}px`);
      root.style.setProperty('--vvt', `${vv.offsetTop}px`);
      const kb = window.innerHeight - vv.height > 120;
      appEl()?.classList.toggle('kb-open', kb && isNarrow());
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
function ownsEdge(): boolean {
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
  const set = (x: number) => col.style.setProperty('transform', `translate3d(${x}px, 0, 0)`);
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
        if (!go) col.style.removeProperty('transform');
      };
      col.addEventListener('transitionend', finish, { once: true });
      window.setTimeout(finish, 320);
      if (!go) return;
      window.setTimeout(() => {
        backSwipedAt = performance.now();
        // The list comes out from under the page that just left.
        const root = document.documentElement;
        root.dataset.swipedBack = '';
        window.setTimeout(() => delete root.dataset.swipedBack, 400);
        backHandler?.();
      }, 200);
    }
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
