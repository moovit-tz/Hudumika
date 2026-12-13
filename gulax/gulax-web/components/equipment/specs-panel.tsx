import { Cpu } from "lucide-react"
import { equipmentType, formatSpec } from "@/lib/equipment-types"
import { EditSpecs } from "./edit-specs"

type Asset = {
  id: string; industry_key?: string | null; make: string | null; model: string | null; year: number | null
  registration_or_hull: string | null; serial_or_vin: string | null; station_name: string | null; specialist_meta?: { specs?: Record<string, unknown> } | null
}

/** The facts that matter for this kind of equipment (from lib/equipment-types), with an editor for managers. */
export function SpecsPanel({ asset, canEdit }: { asset: Asset; canEdit: boolean }) {
  const t = equipmentType(asset.industry_key)
  const specs = asset.specialist_meta?.specs ?? {}
  const rows: [string, string][] = [
    ["Make / model", [asset.make, asset.model].filter(Boolean).join(" ") || "—"],
    ["Year", asset.year ? String(asset.year) : "—"],
    [t.identifierLabel, asset.registration_or_hull ?? "—"],
    ...(t.secondIdentifierLabel ? [[t.secondIdentifierLabel, asset.serial_or_vin ?? "—"] as [string, string]] : []),
    [t.locationLabel, asset.station_name ?? "—"],
    ...t.specs.map(f => [f.label, formatSpec(f, specs[f.key])] as [string, string]),
  ]
  // Specs saved under another type (e.g. the industry changed) are still shown, not silently hidden.
  const known = new Set(t.specs.map(f => f.key))
  for (const [k, v] of Object.entries(specs)) if (!known.has(k)) rows.push([k.replace(/_/g, " "), String(v)])
  const missing = t.specs.filter(f => specs[f.key] === undefined || specs[f.key] === "").length

  return (
    <section className="g-card" aria-labelledby={`specs-${asset.id}`}>
      <div className="g-card-header">
        <h2 id={`specs-${asset.id}`}><Cpu size={16} style={{ verticalAlign: -2 }} /> {t.singular} details</h2>
        {canEdit && <EditSpecs asset={{ id: asset.id, industry_key: asset.industry_key ?? null, make: asset.make, model: asset.model, year: asset.year, station_name: asset.station_name, specs: specs as Record<string, string | number> }} />}
      </div>
      <div className="ins-detail-rows">
        {rows.map(([k, v]) => <div key={k} className="ins-dr"><span className="ins-dr-k">{k}</span><span className="ins-dr-v">{v}</span></div>)}
      </div>
      {missing > 0 && t.specs.length > 0 && (
        <p className="g-td-sm" style={{ margin: "8px 0 0" }}>{missing} of {t.specs.length} details not recorded yet{canEdit ? "; add them with Edit." : "."}</p>
      )}
      {t.readings.length > 0 && (
        <p className="g-td-sm" style={{ margin: "8px 0 0" }}>Recorded at each service: {t.readings.join(", ")}.</p>
      )}
    </section>
  )
}
