// The iOS app on an iPad: the page's own bars (the list's top row, the list's ribbon, the conversation's toolbar)
// become native toolbars laid exactly over them, with a clear background, so their buttons are Liquid Glass like
// Mail's. The page keeps deciding what each holds and where it sits; Swift draws it (MailloNativePlugin.setGlass).
// Until the app's Swift side answers (an older build), nothing changes and the page's own bars stay.
import { useEffect, useRef } from 'preact/hooks';
import { ipadNative } from './mobile';
import type { GlassAlign, NativeBarItem, NativeRect } from './native';
import { strip, type Item } from './nativeMenu';

declare const __NATIVE_BUILD__: boolean;

let native: typeof import('./native') | undefined;
/** false once Swift says it has no glass bars (an app built before them). */
let supported: boolean | undefined;
const runs = new Map<string, Map<string, () => void>>();
const sent = new Map<string, { items: string; rect: string }>();
const wanted = new Map<string, { rect: NativeRect; items: NativeBarItem[]; align: GlassAlign } | null>();

if (__NATIVE_BUILD__) {
  import('./native')
    .then((m) => {
      native = m;
      m.onNativeBarPick((bar, item) => runs.get(bar)?.get(item)?.());
      for (const id of wanted.keys()) send(id);
    })
    .catch(() => undefined);
}

/** True where glass bars are used: the iOS app on an iPad, and only if the app's Swift side has them. */
export function glassOn(): boolean {
  return __NATIVE_BUILD__ && ipadNative() && supported !== false;
}

function send(id: string): void {
  if (!native || supported === false) return;
  const w = wanted.get(id);
  const root = document.documentElement;
  if (!w) {
    wanted.delete(id);
    if (sent.delete(id)) native.nativeClearGlass(id);
    root.classList.remove(`glass-${id}`);
    return;
  }
  const items = JSON.stringify(w.items);
  const rect = JSON.stringify(w.rect);
  const last = sent.get(id);
  if (last && last.items === items && last.rect === rect) return;
  sent.set(id, { items, rect });
  native
    .nativeSetGlass(id, w.rect, w.items, w.align, !last || last.items !== items)
    .then(() => {
      supported = true;
      if (wanted.get(id)) root.classList.add(`glass-${id}`);
    })
    .catch((e: { code?: string; message?: string }) => {
      sent.delete(id);
      // An app built before glass bars: keep the page's own bars, everywhere.
      if (e?.code === 'UNIMPLEMENTED' || /not implemented/i.test(e?.message ?? '')) {
        supported = false;
        for (const k of [...root.classList]) if (k.startsWith('glass-')) root.classList.remove(k);
      }
    });
}

function rectOf(r: DOMRect): NativeRect {
  return { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
}

/**
 * Lays a glass toolbar with `items` over what `measure` returns (a rect in the page), or takes it away when items
 * is null. Call it on every render: it sends to Swift only when the items or the place changed, and follows the
 * place when the window or the layout changes size.
 */
export function useGlass(id: string, measure: () => DOMRect | null, items: Item[] | null, align: GlassAlign = 'leading'): void {
  const latest = useRef({ measure, items, align });
  latest.current = { measure, items, align };
  const sync = () => {
    const { measure: m, items: its, align: a } = latest.current;
    const r = its && glassOn() ? m() : null;
    if (!its || !r || r.width < 1 || r.height < 1) {
      if (wanted.has(id)) {
        wanted.set(id, null);
        send(id);
      }
      return;
    }
    const map = new Map<string, () => void>();
    const bar: NativeBarItem[] = its.map(({ run, children, ...rest }) => {
      if (run) map.set(rest.id, run);
      return { id: rest.id, title: rest.title, symbol: rest.symbol ?? '', pressed: rest.checked, disabled: rest.disabled, menu: children ? strip(children, map) : undefined, kind: rest.kind };
    });
    runs.set(id, map);
    wanted.set(id, { rect: rectOf(r), items: bar, align: a });
    send(id);
  };
  useEffect(() => {
    sync();
  });
  useEffect(() => {
    if (!__NATIVE_BUILD__) return;
    const ro = new ResizeObserver(() => sync());
    ro.observe(document.documentElement);
    const main = document.querySelector('.main');
    if (main) ro.observe(main);
    window.addEventListener('resize', sync);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', sync);
      wanted.set(id, null);
      send(id);
      runs.delete(id);
    };
  }, []);
}

/** useGlass as a component that renders nothing, for places where a hook can't go (after an early return). */
export function Glass({ id, measure, items, align = 'leading' }: { id: string; measure: () => DOMRect | null; items: Item[] | null; align?: GlassAlign }) {
  useGlass(id, measure, items, align);
  return null;
}

/** The rect of `el` grown to at least w × h around its centre: room for one glass button and the toolbar's margins. */
export function around(el: Element | null | undefined, w = 64, h = 52): DOMRect | null {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (!r.width) return null;
  const W = Math.max(w, r.width + 20);
  const H = Math.max(h, r.height);
  return new DOMRect(r.left + r.width / 2 - W / 2, r.top + r.height / 2 - H / 2, W, H);
}
