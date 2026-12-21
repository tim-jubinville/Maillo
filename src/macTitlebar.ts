import { macNoTitlebar } from './config';

/*
 * The Mac app has no title bar: a clear strip along the top of the window (28px, MailloViewController.swift) moves
 * the window when dragged. Buttons the page puts in that strip, next to the window buttons (Write in the sidebar),
 * tell the app where they are, so clicks there reach the page instead of moving the window.
 */
const STRIP = 28;
const holes = new Set<HTMLElement>();
let observer: ResizeObserver | null = null;
let queued = false;
let sent = '';

function send() {
  queued = false;
  const rects = [...holes]
    .filter((el) => el.isConnected)
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width > 0 && r.top < STRIP)
    .map((r) => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) }));
  const key = JSON.stringify(rects);
  if (key === sent) return;
  sent = key;
  import('./native').then((m) => m.nativeSetTitlebarHoles(rects)).catch(() => undefined);
}

function queue() {
  if (queued) return;
  queued = true;
  requestAnimationFrame(send);
}

/** A ref for a button in the top strip: `<button ref={titlebarHole}>`. Nothing outside the Mac app. */
export function titlebarHole(el: HTMLElement | null) {
  if (!macNoTitlebar) return;
  if (!observer) {
    observer = new ResizeObserver(queue);
    window.addEventListener('resize', queue);
  }
  if (el) {
    holes.add(el);
    observer.observe(el);
    // The button moves when its row does (the sidebar is dragged wider or narrower).
    if (el.parentElement) observer.observe(el.parentElement);
  } else {
    for (const h of holes) if (!h.isConnected) holes.delete(h);
  }
  queue();
}
