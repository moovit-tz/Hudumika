import "./legacy-storage"
// Skin = visual preset (Classic / Atmosphere), independent of light/dark.
// HeadingFont = display/heading typeface, applied across every theme.
// Resolution order: this device's choice (localStorage) → the workspace default
// set in Settings ▸ Branding (rendered server-side on <style data-gulax-skin>).
export type Skin = "classic" | "atmosphere"
export type HeadingFont = "geist" | "mattone" | "glf-cikutra" | "peace-sans"

export const SKIN_KEY = "gulax-skin"
export const SKIN_EVENT = "gulax:skin-change"
export const FONT_KEY = "gulax-heading-font"
export const FONT_EVENT = "gulax:font-change"

export const HEADING_FONT_OPTIONS: Array<{
  id: HeadingFont
  label: string
  sub: string
  previewFamily: string
  previewWeight: number
}> = [
  { id: "mattone",     label: "Mattone",     sub: "Wide geometric display",  previewFamily: '"Mattone", sans-serif',              previewWeight: 700 },
  { id: "geist",       label: "Geist",       sub: "Clean modern grotesque",  previewFamily: 'var(--font-geist-sans), sans-serif', previewWeight: 900 },
  { id: "glf-cikutra", label: "GLF Cikutra", sub: "Bold variable display",   previewFamily: '"GLF Cikutra", sans-serif',          previewWeight: 700 },
  { id: "peace-sans",  label: "Peace Sans",  sub: "Heavy rounded display",   previewFamily: '"Peace Sans", sans-serif',           previewWeight: 400 },
]

const isSkin = (v: unknown): v is Skin => v === "classic" || v === "atmosphere"
const isFont = (v: unknown): v is HeadingFont =>
  v === "geist" || v === "mattone" || v === "glf-cikutra" || v === "peace-sans"

export function workspaceSkin(): Skin {
  const v = document.querySelector<HTMLElement>("style[data-gulax-skin]")?.dataset.gulaxSkin
  return isSkin(v) ? v : "classic"
}

export function resolveSkin(): Skin {
  try {
    const saved = localStorage.getItem(SKIN_KEY)
    if (isSkin(saved)) return saved
  } catch { /* storage blocked: fall through */ }
  return workspaceSkin()
}

export function applySkin(skin: Skin) {
  document.documentElement.dataset.gulaxSkin = skin
  window.dispatchEvent(new CustomEvent<Skin>(SKIN_EVENT, { detail: skin }))
}

/** Personal override for this device. `null` clears it back to the workspace default. */
export function setDeviceSkin(skin: Skin | null) {
  try {
    if (skin) localStorage.setItem(SKIN_KEY, skin)
    else localStorage.removeItem(SKIN_KEY)
  } catch { /* ignore */ }
  applySkin(skin ?? workspaceSkin())
}

export function workspaceFont(): HeadingFont {
  const v = document.querySelector<HTMLElement>("style[data-gulax-skin]")?.dataset.gulaxFont
  return isFont(v) ? v : "geist"
}

export function resolveFont(): HeadingFont {
  try {
    const saved = localStorage.getItem(FONT_KEY)
    if (isFont(saved)) return saved
  } catch { /* storage blocked: fall through */ }
  return workspaceFont()
}

export function applyFont(font: HeadingFont) {
  document.documentElement.dataset.gulaxFont = font
  window.dispatchEvent(new CustomEvent<HeadingFont>(FONT_EVENT, { detail: font }))
}

/** Personal heading font override for this device. `null` clears back to workspace default. */
export function setDeviceFont(font: HeadingFont | null) {
  try {
    if (font) localStorage.setItem(FONT_KEY, font)
    else localStorage.removeItem(FONT_KEY)
  } catch { /* ignore */ }
  applyFont(font ?? workspaceFont())
}
