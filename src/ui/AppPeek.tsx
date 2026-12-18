import { createPortal } from 'preact/compat';
import { useEffect, useRef, useState } from 'preact/hooks';
import { t } from '../i18n';
import { getPrefs } from '../prefs';
import { setState, type AppState } from '../store';
import { Icon } from './Icon';
import { PanelBody } from './SidePanel';

type PanelId = NonNullable<AppState['panel']>;

/**
 * Where the preview opens: 'side' to the left of the right-hand icon column, 'below' under the desktop web
 * title line's app buttons, lined up with the button's right edge.
 */
export type PeekPlace = 'side' | 'below';

type Peek = { id: PanelId; rect: DOMRect };

/**
 * Hover previews of the side apps: resting on an app's button while the side panel is closed shows that app in a
 * popover, which stays open while the pointer is over it and can be pinned as the side panel.
 */
export function useAppPeek(s: AppState) {
  const [peek, setPeek] = useState<Peek | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const enabled = getPrefs().sidePeek && !s.panel;
  const show = (id: PanelId, el: HTMLElement) => {
    clearTimeout(timer.current);
    if (!enabled) return;
    const rect = el.getBoundingClientRect();
    timer.current = window.setTimeout(() => setPeek({ id, rect }), peek ? 120 : 450);
  };
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setPeek(null), 220);
  };
  const stay = () => clearTimeout(timer.current);
  const close = () => {
    clearTimeout(timer.current);
    setPeek(null);
  };
  useEffect(() => {
    if (!enabled) setPeek(null);
  }, [enabled]);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!peek) return;
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPeek(null);
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [!!peek]);
  /** Props for an app's button: a mouse, trackpad or pen only, since a finger's tap also "enters" the button. */
  const buttonProps = (id: PanelId) => ({
    onPointerEnter: (e: PointerEvent & { currentTarget: HTMLElement }) => e.pointerType !== 'touch' && show(id, e.currentTarget),
    onPointerLeave: (e: PointerEvent) => e.pointerType !== 'touch' && hide()
  });
  return { peek, enabled, buttonProps, stay, hide, close, peekingId: peek?.id };
}

export function AppPeekPopover({
  s,
  p,
  name,
  place,
  stay,
  hide,
  close
}: {
  s: AppState;
  p: Peek;
  name: string;
  place: PeekPlace;
  stay: () => void;
  hide: () => void;
  close: () => void;
}) {
  const { rect } = p;
  const style =
    place === 'side'
      ? { '--peek-top': `${rect.top}px`, right: `${window.innerWidth - rect.left + 8}px` }
      : { top: `${rect.bottom + 8}px`, right: `${Math.max(8, window.innerWidth - rect.right)}px` };
  // Rendered at the app's root so no frosted-glass ancestor (backdrop-filter) clips or repositions it.
  return createPortal(
    <div
      class={`peek ${place}`}
      key={p.id}
      role="dialog"
      aria-label={name}
      style={style}
      onMouseEnter={stay}
      onMouseLeave={hide}
    >
      <div class="peek-head">
        <span>{name}</span>
        <button
          class="ib sm"
          aria-label={t('panel.pin', { name })}
          title={t('panel.pin', { name })}
          onClick={() => {
            close();
            setState({ panel: p.id });
          }}
        >
          <Icon name="pin" size={16} />
        </button>
      </div>
      <div class="panel-body peek-body">
        <PanelBody s={s} p={p.id} />
      </div>
    </div>,
    document.querySelector('.app') ?? document.body
  );
}
