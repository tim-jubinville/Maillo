// The iOS app's list header (config.nativeHeader), on phones, like the Mail app: the bar at the top holds a back
// chevron to the mailboxes, the list's name in large type and the account button (App.tsx, .nav-title); a search
// field and the tabs scroll with the conversations. Once the field has scrolled away the title steps down to a
// compact size. Selecting is a long press and refreshing a pull down, so the list's ribbon only shows while selecting.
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
export function openSearch() {
  const el = document.getElementById('mm-search') as HTMLInputElement | null;
  el?.focus();
  el?.select();
}

export function LargeTitle({ scroller, search = true, aside, children }: { scroller: RefObject<HTMLElement | null>; search?: boolean; aside?: ComponentChildren; children?: ComponentChildren }) {
  const field = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const box = scroller.current;
    const f = field.current;
    if (!box) return;
    let frame = 0;
    let collapsed: boolean | undefined;
    const update = () => {
      frame = 0;
      // Once the search field has scrolled under the bar, the title in the bar steps down to its compact size.
      // (With the search field in the bottom bar instead, as soon as the list moves.)
      const c = box.scrollTop > (f ? f.offsetTop + f.offsetHeight - 4 : 4);
      if (c !== collapsed) {
        collapsed = c;
        appEl()?.classList.toggle('lt-collapsed', c);
      }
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
      {search && (
        <button type="button" class="lt-search" ref={field} onClick={openSearch}>
          <Icon name="search" size={17} />
          <span>{t('search.placeholder')}</span>
        </button>
      )}
      {aside}
      {children}
    </div>
  );
}
