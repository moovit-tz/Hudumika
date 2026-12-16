"use client"

/** Popup: say that a catalogue part does, or doesn't, fit this model, and how you know. */

import { useEffect, useState } from "react"
import { Check, Link2, Search, X } from "lucide-react"
import type { CatalogPart, FitmentRow } from "@/lib/data/catalog"
import { Dialog, F, num, send, str } from "../../catalogue-dialogs"

type Pick = { id: string; name: string; oem_pn: string }

export function FitmentDialog({ modelId, modelName, row, fits: startFits, onClose, onSaved }: {
  modelId: string; modelName: string; row: FitmentRow | null; fits: boolean; onClose: () => void; onSaved: (text: string, fits: boolean) => void
}) {
  const [part, setPart] = useState<Pick | null>(row)
  const [fits, setFits] = useState(row?.fits ?? startFits)
  const [q, setQ] = useState("")
  const [found, setFound] = useState<Pick[] | null>(null)

  useEffect(() => {
    const t = q.trim()
    if (part || t.length < 2) return
    const stop = new AbortController()
    const id = setTimeout(async () => {
      const r = await fetch(`/api/catalog/parts?limit=4&q=${encodeURIComponent(t)}`, { signal: stop.signal }).catch(() => null)
      if (stop.signal.aborted) return
      const d: { parts: CatalogPart[] } | null = r?.ok ? await r.json().catch(() => null) : null
      setFound(d?.parts ?? [])
    }, 250)
    return () => { clearTimeout(id); stop.abort() }
  }, [q, part])

  const year = { className: "g-input", inputMode: "numeric" as const, maxLength: 4, pattern: "[0-9]{4}", title: "A four-digit year", placeholder: "Any" }
  const results = q.trim().length < 2 ? null : found
  return (
    <Dialog wide title={row ? `Edit: ${row.name}` : `Add a part for the ${modelName}`} Icon={Link2} submit={row ? "Save changes" : "Add part"} onClose={onClose} onSubmit={async f => {
      if (!part) return "Choose a part first."
      const body = {
        fits, year_from: num(f, "year_from"), year_to: num(f, "year_to"), engine_code: str(f, "engine_code"), serial_from: str(f, "serial_from"), serial_to: str(f, "serial_to"),
        evidence_note: str(f, "evidence_note") ?? "",
      }
      const err = row ? await send(`fitment/${row.fitment_id}`, "PATCH", body) : await send("fitment", "POST", { ...body, part_id: part.id, model_id: modelId })
      if (!err) onSaved(`${part.name} ${row ? "saved" : "added"}.`, fits)
      return err
    }}>
      {part ? (
        <div className="csp-picked"><span className="cpd-two"><strong>{part.name}</strong><small>{part.oem_pn}</small></span>
          {!row && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setPart(null); setQ("") }}>Change</button>}</div>
      ) : (
        <div className="csp-find">
          <label className="ctl-search"><Search size={15} aria-hidden="true" />
            <input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); if (results?.length === 1) setPart(results[0]) } }}
              autoFocus autoComplete="off" maxLength={100} placeholder="Find the part by number or name" aria-label="Find the part" /></label>
          <div className="csp-results" aria-live="polite">
            {results === null ? <p>Type at least two letters or digits.</p> : results.length === 0 ? <p>No part matches. Add it under Catalogue ▸ Parts first.</p>
              : results.map(p => <button key={p.id} type="button" onClick={() => setPart({ id: p.id, name: p.name, oem_pn: p.oem_pn })}><strong>{p.name}</strong><small>{p.oem_pn}</small></button>)}
          </div>
        </div>
      )}
      <div className="ctl-fields">
        <div className="ctl-f csp-full"><span className="g-label" id="csp-fits">Does it fit?</span>
          <div className="ctl-seg csp-seg" role="group" aria-labelledby="csp-fits">
            <button type="button" aria-pressed={fits} className={fits ? "is-on" : ""} onClick={() => setFits(true)}><Check size={14} /> Fits</button>
            <button type="button" aria-pressed={!fits} className={!fits ? "is-on" : ""} onClick={() => setFits(false)}><X size={14} /> Doesn&apos;t fit</button>
          </div></div>
        <F label="First year"><input name="year_from" {...year} defaultValue={row?.year_from ?? ""} /></F>
        <F label="Last year"><input name="year_to" {...year} defaultValue={row?.year_to ?? ""} /></F>
        <F label="Engine"><input name="engine_code" className="g-input" maxLength={120} defaultValue={row?.engine_code ?? ""} placeholder="Any" /></F>
        <F label="Serial from"><input name="serial_from" className="g-input" maxLength={120} defaultValue={row?.serial_from ?? ""} placeholder="Any" /></F>
        <F label="Serial to"><input name="serial_to" className="g-input" maxLength={120} defaultValue={row?.serial_to ?? ""} placeholder="Any" /></F>
        <F label="How do you know?" wide><input name="evidence_note" className="g-input" required minLength={3} maxLength={1000} defaultValue={row?.evidence_note ?? ""} placeholder="e.g. Fitted on job JC-0042, or Denso catalogue page 12" /></F>
      </div>
    </Dialog>
  )
}
