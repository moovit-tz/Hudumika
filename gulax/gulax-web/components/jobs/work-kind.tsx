"use client"

import { industryWork, workPlace, type WorkPlace } from "@/lib/industry-work"
import "./work-kind.css"

/** What kind of job it is and where it is done, for one industry. Both decide the job card's checks. */
export function WorkKindPicker({ industry, kind, place, onChange, disabled }: {
  industry: string; kind: string; place: WorkPlace | null
  onChange: (kind: string, place: WorkPlace) => void; disabled?: boolean
}) {
  const { kinds } = industryWork(industry)
  const where = workPlace(industry, kind, place)
  return (
    <div className="wk">
      <div className="wk-kinds" role="radiogroup" aria-label="Type of work">
        {kinds.map(x => (
          // A new kind goes back to where that kind is normally done.
          <button key={x.key} type="button" role="radio" aria-checked={kind === x.key} disabled={disabled} className={`wk-kind${kind === x.key ? " is-on" : ""}`} onClick={() => onChange(x.key, workPlace(industry, x.key))}>
            <strong>{x.label}</strong><span>{x.hint}</span>
          </button>
        ))}
      </div>
      <div className="wk-place" role="radiogroup" aria-label="Where the work is done">
        {([["workshop", "In the workshop"], ["site", "At the customer's place"]] as const).map(([v, label]) => (
          <button key={v} type="button" role="radio" aria-checked={where === v} disabled={disabled} className={where === v ? "is-on" : ""} onClick={() => onChange(kind, v)}>{label}</button>
        ))}
      </div>
    </div>
  )
}
