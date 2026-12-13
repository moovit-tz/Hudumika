"use client"

import { useEffect, useState, useRef, useCallback } from "react"
import { createPortal } from "react-dom"
import { Check, Search } from "lucide-react"

type OptItem = {
  value: string
  label: string
  disabled: boolean
  group?: string
}

type OpenState = {
  select: HTMLSelectElement
  rect: DOMRect
  options: OptItem[]
  selectedValue: string
  highlightIdx: number
  openUp: boolean
  maxHeight: number
}

function readOptions(sel: HTMLSelectElement): OptItem[] {
  const out: OptItem[] = []
  for (const child of Array.from(sel.children)) {
    if (child.tagName === "OPTGROUP") {
      const grp = (child as HTMLOptGroupElement).label
      for (const opt of Array.from(child.children)) {
        if (opt.tagName === "OPTION") {
          const o = opt as HTMLOptionElement
          out.push({ value: o.value, label: o.textContent?.trim() || o.value, disabled: o.disabled, group: grp })
        }
      }
    } else if (child.tagName === "OPTION") {
      const o = child as HTMLOptionElement
      out.push({ value: o.value, label: o.textContent?.trim() || o.value, disabled: o.disabled })
    }
  }
  return out
}

function setNativeSelectValue(sel: HTMLSelectElement, nextValue: string) {
  const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")
  if (desc?.set) desc.set.call(sel, nextValue)
  else sel.value = nextValue
  sel.dispatchEvent(new Event("input", { bubbles: true }))
  sel.dispatchEvent(new Event("change", { bubbles: true }))
}

/**
 * Progressive global enhancer that upgrades every single-value <select>
 * across all Gulax pages into a Hudumika Design System floating dropdown menu
 * (warm #fffdf8 surface, 16px radius, #ff9900 active highlight & checkmark,
 * viewport auto-flip, keyboard navigation, and optional search for 10+ items).
 */
export function CustomSelectEnhancer() {
  const [open, setOpen] = useState<OpenState | null>(null)
  const [filter, setFilter] = useState("")
  const menuRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const close = useCallback(() => {
    setOpen(null)
    setFilter("")
  }, [])

  const openForSelect = useCallback((sel: HTMLSelectElement) => {
    if (sel.disabled || sel.multiple || sel.size > 1 || sel.dataset.nativeSelect === "true") return
    const rect = sel.getBoundingClientRect()
    const options = readOptions(sel)
    if (options.length === 0) return
    const spaceBelow = window.innerHeight - rect.bottom - 16
    const spaceAbove = rect.top - 16
    const openUp = spaceBelow < 220 && spaceAbove > spaceBelow
    const maxHeight = Math.max(160, Math.min(320, openUp ? spaceAbove - 8 : spaceBelow - 8))
    const selectedIdx = Math.max(0, options.findIndex(o => o.value === sel.value))
    setFilter("")
    setOpen({
      select: sel,
      rect,
      options,
      selectedValue: sel.value,
      highlightIdx: selectedIdx,
      openUp,
      maxHeight,
    })
  }, [])

  const pickOption = useCallback((opt: OptItem) => {
    if (!open || opt.disabled) return
    setNativeSelectValue(open.select, opt.value)
    open.select.focus()
    close()
  }, [open, close])

  // Intercept mouse/touch/keyboard open on any <select>
  useEffect(() => {
    function onMouseDown(e: MouseEvent) {
      if (e.button !== 0) return
      const target = e.target as HTMLElement | null
      if (menuRef.current && target && menuRef.current.contains(target)) return
      const sel = target?.closest("select") as HTMLSelectElement | null
      if (sel && !sel.disabled && !sel.multiple && sel.size <= 1 && sel.dataset.nativeSelect !== "true") {
        e.preventDefault()
        if (open && open.select === sel) {
          close()
        } else {
          sel.focus()
          openForSelect(sel)
        }
        return
      }
      if (open) close()
    }

    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null
      if (!open) {
        if (target?.tagName === "SELECT" && (e.key === "Enter" || e.key === " " || e.key === "ArrowDown")) {
          const sel = target as HTMLSelectElement
          if (!sel.disabled && !sel.multiple && sel.size <= 1 && sel.dataset.nativeSelect !== "true") {
            e.preventDefault()
            openForSelect(sel)
          }
        }
        return
      }
      if (e.key === "Escape" || e.key === "Tab") {
        e.preventDefault()
        open.select.focus()
        close()
      }
    }

    function onScrollOrResize(e: Event) {
      if (!open) return
      if (menuRef.current && e.target instanceof Node && menuRef.current.contains(e.target)) return
      close()
    }

    document.addEventListener("mousedown", onMouseDown, true)
    document.addEventListener("keydown", onKeyDown, true)
    window.addEventListener("resize", onScrollOrResize)
    window.addEventListener("scroll", onScrollOrResize, true)
    return () => {
      document.removeEventListener("mousedown", onMouseDown, true)
      document.removeEventListener("keydown", onKeyDown, true)
      window.removeEventListener("resize", onScrollOrResize)
      window.removeEventListener("scroll", onScrollOrResize, true)
    }
  }, [open, openForSelect, close])

  useEffect(() => {
    if (open && open.options.length >= 10) {
      setTimeout(() => searchRef.current?.focus(), 20)
    }
  }, [open])

  if (!open || typeof document === "undefined") return null

  const q = filter.trim().toLowerCase()
  const visible = q
    ? open.options.filter(o => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q))
    : open.options

  const width = Math.max(open.rect.width, 190)
  const left = Math.min(Math.max(12, open.rect.left), window.innerWidth - width - 12)
  const style: React.CSSProperties = open.openUp
    ? {
        position: "fixed",
        left,
        bottom: window.innerHeight - open.rect.top + 6,
        width,
        maxHeight: open.maxHeight,
        zIndex: 2500,
      }
    : {
        position: "fixed",
        left,
        top: open.rect.bottom + 6,
        width,
        maxHeight: open.maxHeight,
        zIndex: 2500,
      }

  let lastGroup: string | undefined = undefined

  return createPortal(
    <div
      ref={menuRef}
      className="hdm-select-menu"
      style={style}
      role="listbox"
      aria-label="Dropdown options"
    >
      {open.options.length >= 10 && (
        <div className="hdm-select-search">
          <Search size={14} aria-hidden="true" />
          <input
            ref={searchRef}
            type="text"
            value={filter}
            onChange={e => setFilter(e.target.value)}
            placeholder="Filter options…"
            aria-label="Filter dropdown options"
          />
        </div>
      )}
      <div className="hdm-select-list">
        {visible.length === 0 ? (
          <div className="hdm-select-empty">No matching options</div>
        ) : (
          visible.map((opt, idx) => {
            const isSelected = opt.value === open.selectedValue
            const showGroup = opt.group && opt.group !== lastGroup
            lastGroup = opt.group
            return (
              <div key={`${opt.value}-${idx}`}>
                {showGroup && <div className="hdm-select-group">{opt.group}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  disabled={opt.disabled}
                  className={`hdm-select-opt${isSelected ? " is-selected" : ""}`}
                  onClick={() => pickOption(opt)}
                >
                  <span className="hdm-select-opt-label">{opt.label}</span>
                  {isSelected && <Check size={14} className="hdm-select-check" aria-hidden="true" />}
                </button>
              </div>
            )
          })
        )}
      </div>
    </div>,
    document.body,
  )
}
