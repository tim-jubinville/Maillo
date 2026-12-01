import { h, type ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';

const loaders: (() => Promise<unknown>)[] = [];

/**
 * A component whose code loads the first time it's shown (or when the browser is idle after start, see
 * preloadLazy), so it isn't part of what every visit downloads before the inbox appears.
 */
export function lazy<P extends object>(load: () => Promise<ComponentType<P>>): ComponentType<P> {
  let C: ComponentType<P> | undefined;
  let pending: Promise<void> | undefined;
  const get = () =>
    (pending ??= load().then(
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
      get().then(() => live && ready(1), () => undefined);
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
