import { useEffect, useState, useSyncExternalStore, type Dispatch, type ReactNode, type SetStateAction } from 'react';

/**
 * Browser-only values (localStorage preferences, the document's theme, the
 * screen) on pages the Next server renders (phase 2d).
 *
 * The server cannot see them, so its HTML uses each value's default, and the
 * browser's hydration render must match it. React tells the two apart for
 * us: useSyncExternalStore returns the server snapshot on the server and
 * while hydrating, and the client snapshot for every other render — so a
 * component mounted later (a client-side navigation, an opened panel), and
 * the whole Vite app, which never hydrates, read the real value straight
 * away. Per component, not per page: streamed Suspense sections hydrate
 * after the rest of the page.
 */
const noSubscribe = () => () => {};

/** False on the server and while hydrating server HTML; true otherwise. */
export function useCanUseDom(): boolean {
  return useSyncExternalStore(noSubscribe, () => true, () => false);
}

/**
 * useState whose initial value is read from the browser (`read`). While
 * hydrating it starts from `fallback`, which the server rendered, and
 * switches to the real value right after.
 */
export function useBrowserValue<T>(read: () => T, fallback: T): [T, Dispatch<SetStateAction<T>>] {
  const canRead = useCanUseDom();
  const [value, setValue] = useState<T>(() => (canRead ? read() : fallback));
  const [deferred] = useState(!canRead);
  useEffect(() => {
    if (deferred) setValue(read());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return [value, setValue];
}

/**
 * Renders `children` only in the browser; `fallback` on the server and while
 * hydrating. For pages that can't run on a server at all — a Leaflet map
 * touches `window` as its module loads — so the server never imports them.
 */
export function ClientOnly({ children, fallback = null }: { children: ReactNode; fallback?: ReactNode }) {
  return useCanUseDom() ? children : fallback;
}
