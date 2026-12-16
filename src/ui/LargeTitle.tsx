// The iOS app's large title (config.nativeHeader), on phones: like the Mail app, the list opens with its name in
// large type and a search field under it, both scrolling with the conversations. Once the title has scrolled away,
// a small copy of it shows in the middle of the top bar (App.tsx, .nav-title). Pulling down past the top stretches
// the title a little, as iOS does. Selecting is a long press and refreshing a pull down, so the list's ribbon only
// shows while selecting.
import type { ComponentChildren, RefObject } from 'preact';
import { useEffect, useRef } from 'preact/hooks';
import { config } from '../config';
import { t } from '../i18n';
import { useNarrow } from '../mobile';
import { Icon } from './Icon';

declare const __NATIVE_BUILD__: boolean;

if (__NATIVE_BUILD__ && config.nativeHeader) document.documentElement.classList.add('native-header');

/** True in the iOS app with nativeHeader on, on a phone. */
export function useLargeTitle(): boolean {
  const narrow = useNarrow();
  return __NATIVE_BUILD__ && config.nativeHeader && narrow;
}

function appEl() {
  return document.querySelector<HTMLElement>('.app');
}

/** The search field under the title opens the header's search (SearchBox), which takes over the top bar. */
function openSearch() {
  const el = document.getElementById('mm-search') as HTMLInputElement | null;
  el?.focus();
  el?.select();
}

export function LargeTitle({ title, scroller, aside, children }: { title: string; scroller: RefObject<HTMLElement | null>; aside?: ComponentChildren; children?: ComponentChildren }) {
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const h = head.current;
    if (!box || !h) return;
    let frame = 0;
    let collapsed: boolean | undefined;
    const update = () => {
      frame = 0;
      const y = box.scrollTop;
      // The title's bottom edge, measured from the top of the list's scrolling content.
      const bottom = h.offsetTop + h.offsetHeight;
      const c = y > bottom - 8;
      if (c !== collapsed) {
        collapsed = c;
        appEl()?.classList.toggle('lt-collapsed', c);
      }
      // Fades as it slides under the bar; grows a little when pulled down past the top (rubber band).
      h.style.setProperty('--lt-fade', `${Math.max(0, Math.min(1, 1 - y / bottom))}`);
      h.style.setProperty('--lt-grow', `${1 + Math.min(0.12, Math.max(0, -y) / 600)}`);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    box.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      box.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(frame);
      appEl()?.classList.remove('lt-collapsed');
    };
  }, [scroller.current]);
  return (
    <div class="lt">
      <div class="lt-row">
        <h1 class="lt-title ell" ref={head}>{title}</h1>
        {aside}
      </div>
      <button type="button" class="lt-search" onClick={openSearch}>
        <Icon name="search" size={17} />
        <span>{t('search.placeholder')}</span>
      </button>
      {children}
    </div>
  );
}
