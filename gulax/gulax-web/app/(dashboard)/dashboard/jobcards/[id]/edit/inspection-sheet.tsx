"use client"

import { useState, type ReactNode } from "react"
import { NumberInput } from "@/components/ui/number-input"
import type { InspectionSheet, PointStatus, SheetAnswers } from "@/lib/inspection-sheets"

/** The inspection of anything that isn't a car: graded points, then measurements, then notes. */
export function InspectionSheetForm({ sheet, value, onChange, toggle }: {
  sheet: InspectionSheet; value: SheetAnswers; onChange: (v: SheetAnswers) => void
  toggle: (value: PointStatus, onChange: (v: PointStatus) => void, label: string) => ReactNode
}) {
  const [tab, setTab] = useState<"points" | "readings" | "notes">("points")
  const g = sheet.grid
  return (
    <>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, flexWrap: "wrap" }}>
        <div className="jec-mpi-tabs" role="tablist" aria-label="Inspection sections">
          {([["points", "Checks"], ["readings", "Measurements"], ["notes", "Notes"]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? "is-on" : ""} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <div className="mpi-legend" style={{ margin: 0 }}>
          <span className="mpi-legend-item"><span className="g-badge g-badge-green">OK</span></span>
          <span className="mpi-legend-item"><span className="g-badge g-badge-amber">! Attention</span></span>
          <span className="mpi-legend-item"><span className="g-badge g-badge-red">!! Critical</span></span>
        </div>
      </div>

      {tab === "points" && (
        <div className="mpi-grid">
          {sheet.sections.map(s => (
            <div key={s.title} className="mpi-section">
              <div className="mpi-section-title">{s.title}</div>
              {s.items.map(item => (
                <div key={item} className="mpi-row">
                  <span className="mpi-item-label">{item}</span>
                  {toggle(value.points[item] ?? null, v => onChange({ ...value, points: { ...value.points, [item]: v } }), item)}
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {tab === "readings" && (
        <div className={g ? "jec-row-2" : undefined}>
          {g && (
            <div className="mpi-section">
              <div className="mpi-section-title">{g.title}</div>
              <div className="mpi-tire-grid" style={{ gridTemplateColumns: `minmax(96px, 1.4fr) repeat(${g.positions.length}, minmax(0, 1fr))` }}>
                <div className="mpi-tire-hdr" />
                {g.positions.map(p => <div key={p} className="mpi-tire-hdr">{p}</div>)}
                {g.rows.map(r => [
                  <div key={r.key} className="mpi-tire-label">{r.label}</div>,
                  ...g.positions.map(p => (
                    <NumberInput key={`${r.key}-${p}`} className="mpi-tire-input" min="0" step="any" placeholder="—" aria-label={`${r.label}, ${p}`} value={value.grid[r.key]?.[p] ?? ""}
                      onChange={e => onChange({ ...value, grid: { ...value.grid, [r.key]: { ...value.grid[r.key], [p]: e.target.value } } })} />
                  )),
                ])}
              </div>
            </div>
          )}
          <div className="mpi-section">
            <div className="mpi-section-title">Readings</div>
            {sheet.readings.map(name => (
              <label key={name} className="mpi-row">
                <span className="mpi-item-label">{name}</span>
                {/* Text, not a number: certificate and sample numbers go here too. */}
                <input className="mpi-tire-input jec-reading" inputMode={name.endsWith(" no.") ? "text" : "decimal"} maxLength={40} placeholder="—" value={value.readings[name] ?? ""}
                  onChange={e => onChange({ ...value, readings: { ...value.readings, [name]: e.target.value } })} />
              </label>
            ))}
          </div>
        </div>
      )}

      {tab === "notes" && (
        <div className="jec-field">
          <label className="jec-label" htmlFor="jec-sheet-notes">Notes for the workshop</label>
          <textarea id="jec-sheet-notes" className="g-textarea" rows={5} maxLength={4000} value={value.notes} onChange={e => onChange({ ...value, notes: e.target.value })} placeholder="Anything else you saw" />
        </div>
      )}
    </>
  )
}
