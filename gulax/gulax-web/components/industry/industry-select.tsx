"use client"

import { useEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Check, ChevronDown, Layers } from "lucide-react"
import { useIndustry } from "@/lib/industry-context"
import { UnitIcon } from "./unit-art"
import "./industry.css"

/** Chooses which industry the workflow pages show. Renders nothing when the workspace has only one. */
export function IndustrySelect() {
  const { industries, active, multi, name, choose, pending } = useIndustry()
  const [open, setOpen] = useState(false)
  /** Where the menu goes. It is drawn on the page itself: page headers clip whatever hangs out of them. */
  const [at, setAt] = useState({ top: 0, left: 0, width: 260 })
  const ref = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const many = industries.length > 7

  const toggle = () => {
    const r = ref.current?.getBoundingClientRect()
    if (r) {
      const width = Math.min(many ? 540 : 260, window.innerWidth - 24)
      setAt({ top: r.bottom + 6, left: Math.max(12, Math.min(r.left, window.innerWidth - width - 12)), width })
    }
    setOpen(o => !o)
  }

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false) }
    const onMove = () => setOpen(false)
    menu.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); ref.current?.querySelector("button")?.focus() } }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    window.addEventListener("resize", onMove)
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); window.removeEventListener("resize", onMove) }
  }, [open])

  if (!multi) return null
  const label = active ? name(active) : "All industries"
  const options: [string | null, string][] = [[null, "All industries"], ...industries.map((i): [string, string] => [i.key, i.name])]

  return (
    <div className="ind-sel" ref={ref}>
      <button type="button" className={`ind-sel-btn${active ? " is-set" : ""}`} aria-haspopup="listbox" aria-expanded={open} aria-busy={pending}
        aria-label={`Industry: ${label}`} onClick={toggle}>
        {active ? <UnitIcon industry={active} size={16} /> : <Layers size={16} aria-hidden="true" />}
        <span>{label}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && createPortal(
        <div ref={menu} className="ind-sel-menu" role="listbox" aria-label="Show records for" data-many={many || undefined} style={at}>
          {options.map(([key, text]) => (
            <button key={key ?? "all"} type="button" role="option" aria-selected={key === active} className="ind-sel-opt"
              onClick={() => { setOpen(false); if (key !== active) choose(key) }}>
              {key ? <UnitIcon industry={key} size={17} /> : <Layers size={17} aria-hidden="true" />}
              <span>{text}</span>
              {key === active && <Check size={15} aria-hidden="true" />}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  )
}

/** The industry of one record, shown only while several industries are listed together. `always`: the list ignores the selector. */
export function IndustryTag({ industry, always }: { industry: string | null | undefined; always?: boolean }) {
  const { multi, active, name } = useIndustry()
  if (!multi || (active && !always) || !industry) return null
  return <span className="ind-tag">{name(industry)}</span>
}
