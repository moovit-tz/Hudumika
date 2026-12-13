/**
 * The app's browser keys were renamed from "gereji-…" to "gulax-…" (2026-12-13). On first load in
 * a browser that still has the old keys, copy them across once so nobody loses a saved theme,
 * language, sidebar state, search history, consent or CCTV log view. Safe to import anywhere:
 * it runs once per page load, in the browser only, before components read storage.
 */
const OLD = "gereji-"
const NEW = "gulax-"

function move(store: Storage) {
  const keys: string[] = []
  for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith(OLD)) keys.push(k) }
  for (const k of keys) {
    const next = NEW + k.slice(OLD.length)
    const v = store.getItem(k)
    if (v !== null && store.getItem(next) === null) store.setItem(next, v)
    store.removeItem(k)
  }
}

if (typeof window !== "undefined" && !(window as unknown as { __gulaxKeysMoved?: boolean }).__gulaxKeysMoved) {
  (window as unknown as { __gulaxKeysMoved?: boolean }).__gulaxKeysMoved = true
  try { move(window.localStorage) } catch { /* storage blocked */ }
  try {
    const cart = window.localStorage.getItem("gereji_gms_cart_v1")
    if (cart !== null && window.localStorage.getItem("gulax_gms_cart_v1") === null) window.localStorage.setItem("gulax_gms_cart_v1", cart)
    window.localStorage.removeItem("gereji_gms_cart_v1")
  } catch { /* storage blocked */ }
  try { move(window.sessionStorage) } catch { /* storage blocked */ }
  try {
    const m = document.cookie.match(/(?:^|; )gereji-lang=([^;]*)/)
    if (m && !/(?:^|; )gulax-lang=/.test(document.cookie)) document.cookie = `gulax-lang=${m[1]}; path=/; max-age=31536000; SameSite=Lax`
    if (m) document.cookie = "gereji-lang=; path=/; max-age=0; SameSite=Lax"
  } catch { /* cookies blocked */ }
}

export {}
