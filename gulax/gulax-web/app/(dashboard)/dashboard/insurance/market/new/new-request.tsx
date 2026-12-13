"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Field, Select, str, todayIso } from "@/components/market/action-form"
import { im } from "../_call"

type Opt = { id: string; label: string }
const CLASSES: [string, string][] = [["car", "Car"], ["truck", "Truck"], ["bus", "Bus"], ["motorcycle", "Motorcycle"], ["three_wheeler", "Three-wheeler"], ["trailer", "Trailer"],
  ["plant", "Plant / machinery"], ["generator", "Generator"], ["compressor", "Compressor"], ["agricultural", "Agricultural"], ["marine", "Marine"], ["aircraft", "Aircraft"], ["other", "Other"]]
const COVERS: [string, string][] = [["comprehensive", "Comprehensive"], ["tpft", "Third party, fire and theft"], ["tpo", "Third party only"], ["act_only", "Act only"]]

export function NewRequest({ customers, vehicles, applications, preset }: {
  customers: { id: string; name: string }[]; vehicles: (Opt & { customerId: string | null })[]; applications: Opt[]; preset: { vehicle?: string; application?: string }
}) {
  const router = useRouter()
  const [source, setSource] = useState<"asset" | "finance_application" | "storefront">(preset.application ? "finance_application" : preset.vehicle ? "asset" : "asset")
  const [vehicle, setVehicle] = useState(preset.vehicle ?? "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const owner = vehicles.find(v => v.id === vehicle)?.customerId ?? ""

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setBusy(true); setError("")
    const f = new FormData(e.currentTarget)
    const n = (k: string) => (str(f, k) ? Number(str(f, k)) : undefined)
    const body: Record<string, unknown> = { source, cover_type: str(f, "cover_type"), cover_start: str(f, "cover_start"), use_type: str(f, "use_type"), request_key: crypto.randomUUID() }
    if (source === "finance_application") body.finance_application_id = str(f, "finance_application_id")
    else {
      if (source === "asset") body.vehicle_id = vehicle
      body.customer_id = str(f, "customer_id") || undefined
      body.asset_class = str(f, "asset_class")
      body.sum_insured = n("sum_insured")
      body.currency = str(f, "currency").toUpperCase()
      if (str(f, "asset_description")) body.asset_description = str(f, "asset_description")
      if (str(f, "interested_party")) body.interested_party = str(f, "interested_party")
    }
    if (str(f, "holder_id_number")) body.holder_id_number = str(f, "holder_id_number")
    try {
      const r = await im<{ request: { id: string } }>("POST", "requests", body)
      router.push(`/dashboard/insurance/market/${r.request.id}`)
    } catch (err) { setError((err as Error).message); setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="g-card" style={{ display: "grid", gap: 14, padding: 18, maxWidth: 720 }}>
      <fieldset style={{ border: 0, padding: 0, margin: 0, display: "flex", gap: 16, flexWrap: "wrap" }}>
        <legend className="g-label">Start from</legend>
        {([["asset", "A vehicle you hold"], ["finance_application", "A financing application"], ["storefront", "A customer only"]] as const).map(([v, l]) => (
          <label key={v} style={{ display: "flex", gap: 6, alignItems: "center" }}><input type="radio" name="source" checked={source === v} onChange={() => setSource(v)} /> {l}</label>
        ))}
      </fieldset>

      {source === "finance_application" ? (
        applications.length === 0
          ? <p className="g-td-sm">You have no open financing applications.</p>
          : <Select label="Financing application" name="finance_application_id" required defaultValue={preset.application} options={applications.map(a => [a.id, a.label])} />
      ) : (
        <>
          {source === "asset" && (
            <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Vehicle</span>
              <select className="g-input" required value={vehicle} onChange={e => setVehicle(e.target.value)}>
                <option value="">Choose…</option>{vehicles.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
              </select></label>
          )}
          <label className="g-form-group" style={{ margin: 0 }}><span className="g-label">Customer (policyholder){source === "asset" && owner ? ": defaults to the vehicle's owner" : ""}</span>
            <select className="g-input" name="customer_id" required={source === "storefront" || !owner} defaultValue="" key={owner}>
              <option value="">{owner ? "The vehicle's owner" : "Choose…"}</option>{customers.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
            <Select label="Asset class" name="asset_class" options={CLASSES} />
            <Field label="Sum insured (market value)" name="sum_insured" type="number" min={1} step="0.01" required />
            <Field label="Currency" name="currency" defaultValue="TZS" maxLength={3} minLength={3} required />
          </div>
          {source === "storefront" && <Field label="Asset description" name="asset_description" required minLength={3} maxLength={300} />}
          <Field label="Interested party (e.g. a lender), if any" name="interested_party" maxLength={200} />
        </>
      )}

      <div style={{ display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
        <Select label="Cover" name="cover_type" options={COVERS} />
        <Select label="Use" name="use_type" options={[["private", "Private"], ["commercial", "Commercial"], ["hire", "Hire"], ["psv", "Public service"]]} />
        <Field label="Cover starts" name="cover_start" type="date" min={todayIso()} defaultValue={todayIso()} required />
      </div>
      <Field label="Holder's ID number (shared only under consent)" name="holder_id_number" maxLength={60} />
      {error && <span role="alert" style={{ color: "var(--st-red)" }}>{error}</span>}
      <div><button className="g-btn g-btn-primary" disabled={busy}>{busy ? "Creating…" : "Create request"}</button></div>
    </form>
  )
}
