import { h, type ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { busyMessages, getState } from '../store';

const loaders: (() => Promise<unknown>)[] = [];

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const RELOADED = 'maillo.reloaded';

/**
 * Code this page needs is gone while the connection works: Maillo was updated on the server since the page was
 * opened. Loading it again gets the new version. Once per quarter hour at most, never with a message being written.
 */
function staleBuild() {
  if (navigator.onLine === false || getState().compose || busyMessages()) return;
  try {
    if (Date.now() - Number(sessionStorage.getItem(RELOADED) ?? 0) < 15 * 60_000) return;
    sessionStorage.setItem(RELOADED, String(Date.now()));
  } catch {
    return;
  }
  location.reload();
}

/**
 * A component whose code loads the first time it's shown (or when the browser is idle after start, see
 * preloadLazy), so it isn't part of what every visit downloads before the inbox appears.
 */
export function lazy<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let C: ComponentType<P> | undefined;
  let pending: Promise<void> | undefined;
  const get = () =>
    (pending ??= load().catch(() => pause(1000).then(load)).then(
      (c) => void (C = c),
      (e) => {
        // Offline before the code was ever fetched: try again next time it's shown.
        pending = undefined;
        throw e;
      }
    ));
  loaders.push(get);
  return function Lazy(props: P) {
    const [, ready] = useState(0);
    useEffect(() => {
      if (C) return;
      let live = true;
      get().then(() => live && ready(1), () => live && staleBuild());
      return () => {
        live = false;
      };
    }, []);
    return C ? h(C, props) : null;
  };
}

/** Fetches every lazy component's code once the browser has a quiet moment, so opening one later is instant. */
export function preloadLazy() {
  const run = () => loaders.forEach((l) => l().catch(() => undefined));
  const idle = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
  if (idle) idle(run, { timeout: 5000 });
  else setTimeout(run, 2000);
}
