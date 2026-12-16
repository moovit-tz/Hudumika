"use client"

/** One provider's answer, as a card that sits beside the others: the price, three facts, and everything else in a popup. */
import { useState, type ReactNode } from "react"
import { Two } from "./desk"
import { Popup } from "./shelf"

export type TileList = { title: string; items: string[] }
export function OfferTile({ name, sub, badge, price, unit, waiting, facts = [], more = [], lists = [], wording, notes = [], children }: {
  name: string; sub: string; badge: [string, string]
  price?: string; unit?: string
  /** Shown where the price goes while there is none. */
  waiting?: string
  facts?: [string, string][]; more?: [string, string][]; lists?: TileList[]; wording?: string | null
  notes?: [string, string][]; children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const shown = lists.filter(l => l.items.length)
  return (
    <article className="mkt-card is-tile">
      <div className="mkt-card-top"><span className="isx-avatar" aria-hidden="true">{name.slice(0, 2).toUpperCase()}</span><Two a={name} b={sub} /><span className={`g-badge ${badge[1]}`}>{badge[0]}</span></div>
      <div className={`mkt-price${price ? "" : " is-out"}`}><strong>{price ?? waiting}</strong>{price && unit && <small>{unit}</small>}</div>
      {facts.length > 0 && <dl className="mkt-facts">{facts.map(([k, v]) => <div key={k}><dt>{k}</dt><dd title={v}>{v}</dd></div>)}</dl>}
      {notes.map(([k, v]) => <p key={k} className="mkt-note"><b>{k}</b> {v}</p>)}
      <div className="mkt-tile-foot">
        {(more.length > 0 || shown.length > 0) && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setOpen(true)}>Details</button>}
        {children}
      </div>
      {open && (
        <Popup title={`${name}: ${sub}`} onClose={() => setOpen(false)}>
          <dl className="mkt-detail">{[...(price ? [["Total", price] as [string, string]] : []), ...facts, ...more].map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
          {shown.map(l => <div key={l.title}><strong style={{ fontSize: 13 }}>{l.title}</strong><ul className="mkt-list">{l.items.map(i => <li key={i}>{i}</li>)}</ul></div>)}
          {wording && <details><summary className="g-td-sm">Full wording</summary><p className="g-td-sm" style={{ whiteSpace: "pre-wrap" }}>{wording}</p></details>}
        </Popup>
      )}
    </article>
  )
}

export function PopupButton({ label, title, variant = "outline", children }: { label: string; title: string; variant?: "outline" | "primary"; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" className={`g-btn g-btn-${variant}`} onClick={() => setOpen(true)}>{label}</button>
    {open && <Popup title={title} wide onClose={() => setOpen(false)}>{children}</Popup>}
  </>
}
