"use client"
import "./yard-addon.css"
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/navigation"
import { AlertTriangle, CalendarClock, KeyRound, Link2, MapPin, Package, Receipt, X } from "lucide-react"

/**
 * Yard & Parking and Wash Bays are two paid add-ons, switched and priced separately. This switch (GMS
 * board, their own pages while off, Settings ▸ Modules) opens a popup that says what it costs before
 * anything is charged.
 */
export type AddonKey = "yard" | "wash"
type Addon = {
  on: boolean; available: boolean; free: boolean; monthly_price: number; annual_price: number; currency: string; billing_cycle: "monthly" | "annual"
  charge_today: number; period_end: string; already_billed: boolean; open: number; can_manage: boolean
}
const ADDONS = {
  yard: {
    name: "Yard & Parking",
    parts: [
      { Icon: MapPin, text: "Live map of every bay" },
      { Icon: Receipt, text: "Parking charged by the hour" },
      { Icon: KeyRound, text: "Check-in, keys and photos" },
      { Icon: Link2, text: "Online parking bookings" },
    ],
    open: ["vehicle still in the yard", "vehicles still in the yard"],
    stops: "The yard map, check-ins and online parking bookings stop straight away.",
  },
  wash: {
    name: "Wash Bays",
    parts: [
      { Icon: CalendarClock, text: "Wash bookings by the hour" },
      { Icon: Receipt, text: "Bill each wash when it's done" },
      { Icon: Package, text: "Prepaid wash packages" },
      { Icon: Link2, text: "Online wash bookings" },
    ],
    open: ["wash still to do", "washes still to do"],
    stops: "Wash bookings, here and online, stop straight away.",
  },
} as const
export const addonName = (k: AddonKey) => ADDONS[k].name
const money = (n: number, currency: string) => `${currency} ${n.toLocaleString("en-US", currency === "USD" ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 2 })}`
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function AddonSwitch({ addon, on, className = "" }: { addon: AddonKey; on: boolean; className?: string }) {
  const [open, setOpen] = useState(false)
  const label = ADDONS[addon].name
  return (
    <>
      <button type="button" role="switch" aria-checked={on} aria-label={`${label}: ${on ? "on" : "off"}`} title={`Turn ${label} ${on ? "off" : "on"}`}
        className={`yad-switch ${className}`} onClick={() => setOpen(true)}><i aria-hidden="true" /></button>
      {open && <AddonDialog addon={addon} onClose={() => setOpen(false)} />}
    </>
  )
}

export function AddonButton({ addon, children, className }: { addon: AddonKey; children: React.ReactNode; className: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>{children}</button>
      {open && <AddonDialog addon={addon} onClose={() => setOpen(false)} />}
    </>
  )
}

function AddonDialog({ addon, onClose }: { addon: AddonKey; onClose: () => void }) {
  const router = useRouter()
  const k = ADDONS[addon]
  const [a, setA] = useState<Addon | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    let gone = false
    fetch(`/api/yard-addon?addon=${addon}`).then(async r => {
      const d = await r.json().catch(() => null)
      if (gone) return
      if (r.ok && d) setA(d); else setError(d?.error ?? "Couldn't load the price. Close this and try again.")
    }).catch(() => { if (!gone) setError("Couldn't load the price. Close this and try again.") })
    return () => { gone = true }
  }, [addon])
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", esc)
    return () => window.removeEventListener("keydown", esc)
  }, [busy, onClose])

  async function flip() {
    if (!a) return
    setBusy(true); setError("")
    const r = await fetch("/api/yard-addon", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ addon, on: !a.on }) }).catch(() => null)
    if (!r?.ok) { setBusy(false); setError((await r?.json().catch(() => null))?.error ?? "That didn't go through. Try again."); return }
    router.refresh()
    onClose()
  }

  // Invoices run on UTC calendar months.
  const yearly = a?.billing_cycle === "annual"
  const month = new Date().toLocaleDateString("en-GB", { month: "long", timeZone: "UTC" })
  // The workspace's own period: this month, or its billing year.
  const end = a ? new Date(`${a.period_end}T00:00:00Z`) : new Date()
  const day = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC", ...(yearly ? { year: "numeric" } : {}) })
  const next = day(new Date(end.getTime() + 86_400_000))
  const rate = a ? yearly ? `${money(a.annual_price, a.currency)} a year` : `${money(a.monthly_price, a.currency)} a month` : ""
  const openWork = a?.open ? count(a.open, k.open[0], k.open[1]) : ""

  return createPortal(
    <div className="g-modal-backdrop yad-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="g-modal yad-modal" role="dialog" aria-modal="true" aria-labelledby="yad-t">
        <div className="g-modal-header">
          <div className="g-modal-title" id="yad-t">{a ? `Turn ${a.on ? "off" : "on"} ${k.name}` : k.name}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body yad-body" aria-busy={!a && !error}>
          <div className="yad-hero">
            <AddonArt addon={addon} />
            <div>
              <span className="yad-rate">{a ? a.free ? "Free" : rate : "…"}</span>
              <small>{a ? a.free ? "for your workspace, because you already used it" : "billed to your Hudumika workspace" : "Getting your price"}</small>
            </div>
          </div>
          {a && !a.on && <>
            <ul className="yad-list">{k.parts.map(({ Icon, text }) => <li key={text}><Icon size={15} aria-hidden="true" /> {text}</li>)}</ul>
            <dl className="yad-bill">
              <div><dt>Today</dt><dd>{a.already_billed ? <>Nothing to pay <small>{yearly ? "this year" : month} is already billed</small></> : <>{money(a.charge_today, a.currency)} <small>{yearly ? `until ${day(end)}` : `for the rest of ${month}`}</small></>}</dd></div>
              <div><dt>From {next}</dt><dd>{rate}</dd></div>
            </dl>
          </>}
          {a?.on && <>
            {openWork && <p className="yad-warn"><AlertTriangle size={16} aria-hidden="true" /> <span>{openWork}. Finish and bill {a.open === 1 ? "it" : "them"} first, or you won&apos;t be able to until you turn this back on.</span></p>}
            <ul className="yad-notes">
              <li>{k.stops}</li>
              <li>{addon === "yard" ? "Your bays, tariffs and history are kept." : "Your wash lanes, prices and history are kept."}</li>
              <li>{a.free
                ? `Your free use ends. Turning it back on costs ${rate}.`
                : `Billing stops after ${yearly ? "this year" : month}. There's no refund for the time left, but turning it back on before then is free.`}</li>
            </ul>
          </>}
          {a && !a.can_manage && <p className="yad-warn"><AlertTriangle size={16} aria-hidden="true" /> <span>Only a workspace admin or manager can change this.</span></p>}
          {a && !a.on && !a.available && <p className="yad-warn"><AlertTriangle size={16} aria-hidden="true" /> <span>This add-on isn&apos;t on sale at the moment.</span></p>}
          {error && <p className="yad-err" role="alert">{error}</p>}
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={onClose}>{a?.on ? "Keep it on" : "Not now"}</button>
          <button type="button" className={`g-btn g-btn-sm ${a?.on ? "g-btn-danger" : "g-btn-primary"}`} disabled={!a || busy || !a.can_manage || (!a.on && !a.available)} onClick={flip}>
            {busy ? "Working…" : !a ? "Turn on" : a.on ? "Turn off" : a.already_billed ? "Turn on" : `Turn on for ${money(a.charge_today, a.currency)}`}
          </button>
        </div>
      </div>
    </div>, document.body)
}

/** Yard: a car between two bay lines under a P sign. Wash: the car under a wash arch. */
export function AddonArt({ addon, size = 92 }: { addon: AddonKey; size?: number }) {
  return (
    <svg className="yad-art" width={size} height={size * 0.76} viewBox="0 0 92 70" fill="none" aria-hidden="true">
      {addon === "wash" ? <>
        <path d="M10 62V16a8 8 0 0 1 8-8h56a8 8 0 0 1 8 8v46" className="l" />
        <path d="M30 14v5M46 14v7M62 14v5M38 24v4M54 24v4" className="b" />
      </> : <>
        <path d="M12 62V30M80 62V30" className="l" />
        <rect x="36" y="5" width="20" height="20" rx="5" className="b" />
        <path d="M43 20V10h4.500a3.200 3.200 0 0 1 0 6.400H43" className="b" />
      </>}
      <path d="M4 62h84" className="l" />
      <path d="M24 56V46l6-11a5 5 0 0 1 4.400-2.600h23.200A5 5 0 0 1 62 35l6 11v10z" className="c" />
      <path d="M29 45h34" className="l" />
      <path d="M28 56v4h7v-4M57 56v4h7v-4" className="l" />
      <path d="M30 50.500h5M57 50.500h5" className="b" />
    </svg>
  )
}
