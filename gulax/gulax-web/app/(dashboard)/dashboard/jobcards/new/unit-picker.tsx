"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { ChevronLeft, ChevronRight, Plus, Search } from "lucide-react"
import { UnitArt, UnitIcon } from "@/components/industry/unit-art"
import { equipmentType, formatSpec } from "@/lib/equipment-types"
import { formatMeter, unitWords, type WorkspaceIndustry } from "@/lib/units"

/** One vehicle or piece of equipment from /api/vehicles?equipment=1. */
export type Unit = {
  id: string; recordId: string | null; assetId: string | null; industry: string; plate: string; make: string; model: string; year: number | null
  fuelType: string | null; color: string | null; assetName: string | null; site: string | null; meterType: string | null; meter: number | null
  specs: Record<string, unknown>; customerId: string | null; customerName: string | null; customerPhone: string | null
}
const PAGE = 5
const nameOf = (u: Unit) => [u.make, u.model].filter(Boolean).join(" ") || u.assetName || u.plate

/** First step when the workspace works in more than one industry: one tap chooses it and moves on. */
export function IndustryStep({ industries, value, onPick }: { industries: WorkspaceIndustry[]; value: string; onPick: (key: string) => void }) {
  return (
    <div className="njw-inds" role="group" aria-label="Industry">
      {industries.map(i => (
        <button key={i.key} type="button" aria-pressed={value === i.key} className={`njw-ind${value === i.key ? " selected" : ""}`} onClick={() => onPick(i.key)}>
          <span className="njw-ind-art"><UnitArt industry={i.key} /></span>
          <span className="njw-ind-name"><UnitIcon industry={i.key} size={17} /> {i.name}</span>
        </button>
      ))}
    </div>
  )
}

/** Finds equipment by serial, site, name or owner. New equipment is registered on its own form, which asks for what matters for it. */
export function EquipmentPicker({ industry, selected, onSelect }: { industry: string; selected: Unit | null; onSelect: (u: Unit | null) => void }) {
  const words = unitWords(industry)
  const type = equipmentType(industry)
  const [q, setQ] = useState("")
  const [rows, setRows] = useState<Unit[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [page, setPage] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    const t = setTimeout(() => {
      fetch(`/api/vehicles?equipment=1&industry=${encodeURIComponent(industry)}&q=${encodeURIComponent(q.trim())}`, { signal: ctrl.signal })
        .then(async r => { if (!r.ok) throw new Error(); setRows(await r.json()); setFailed(false); setPage(0) })
        .catch(e => { if ((e as Error).name !== "AbortError") { setFailed(true); setRows([]) } })
    }, q ? 250 : 0)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [industry, q])

  if (selected) {
    const facts = type.specs.map(f => [f.label, formatSpec(f, selected.specs?.[f.key])] as const).filter(([, v]) => v !== "—").slice(0, 4)
    return (
      <div className="njw-unit">
        <div className="njw-unit-art"><UnitArt industry={industry} large /></div>
        <div className="njw-unit-head">
          <div>
            <strong>{nameOf(selected)}</strong>
            <span>{[selected.plate, selected.site, selected.customerName].filter(Boolean).join(" · ")}</span>
          </div>
          <button type="button" className="njw-make-change" onClick={() => onSelect(null)}>Change</button>
        </div>
        <dl className="njw-unit-facts">
          <div><dt>Last reading</dt><dd>{formatMeter(selected.meter, industry, selected.meterType)}</dd></div>
          {facts.map(([l, v]) => <div key={l}><dt>{l}</dt><dd>{v}</dd></div>)}
        </dl>
      </div>
    )
  }

  const pages = Math.max(1, Math.ceil((rows?.length ?? 0) / PAGE))
  const shown = (rows ?? []).slice(page * PAGE, (page + 1) * PAGE)
  return (
    <div className="njw-units">
      <div className="njw-units-bar">
        <label className="njw-units-search">
          <Search size={15} aria-hidden="true" />
          <input className="njw-input" type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={words.search} aria-label={`Find ${words.one}`} autoFocus autoComplete="off" />
        </label>
        <Link href={`/dashboard/assets/new?type=${encodeURIComponent(industry)}&then=job`} className="g-btn g-btn-outline"><Plus size={15} /> New {words.one}</Link>
      </div>
      {rows === null ? <p className="njw-finder-note">Loading {words.many}…</p>
        : failed ? <p className="njw-finder-note" role="alert">Couldn&apos;t load the list. Check the connection and type again.</p>
        : rows.length === 0 ? (
          <div className="njw-lookup-empty">
            <UnitArt industry={industry} large />
            <strong>{q ? `No ${words.many} match “${q}”` : `No ${words.many} registered yet`}</strong>
            <p>Register it once and every later job finds it here.</p>
          </div>
        ) : (
          <ul className="njw-unit-list" aria-label={words.Many}>
            {shown.map(u => (
              <li key={u.id}>
                <button type="button" className="njw-unit-row" onClick={() => onSelect(u)}>
                  <span className="njw-unit-ic"><UnitIcon industry={industry} size={20} /></span>
                  <span className="njw-unit-txt"><strong>{nameOf(u)}</strong><span>{[u.plate, u.site].filter(Boolean).join(" · ")}</span></span>
                  <span className="njw-unit-own">{u.customerName ?? "Our own"}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      {pages > 1 && (
        <div className="njw-unit-pager">
          <span>{page * PAGE + 1}–{Math.min((page + 1) * PAGE, rows!.length)} of {rows!.length}</span>
          <button type="button" className="gmsc-icon-btn" disabled={page === 0} onClick={() => setPage(p => p - 1)} aria-label="Previous page"><ChevronLeft size={15} /></button>
          <button type="button" className="gmsc-icon-btn" disabled={page >= pages - 1} onClick={() => setPage(p => p + 1)} aria-label="Next page"><ChevronRight size={15} /></button>
        </div>
      )}
    </div>
  )
}
