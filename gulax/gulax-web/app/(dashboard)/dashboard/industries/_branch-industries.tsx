"use client"

/** Which branch works on what: trucks at one yard, boats at the slipway. */
import { useEffect, useState } from "react"
import Link from "next/link"
import { Settings2 } from "lucide-react"
import { Action } from "@/components/market/action-form"
import { DeskEmpty, DeskTable, Two } from "@/components/market/desk"

type Branch = { id: string; name: string; address: string | null }
type Industry = { industry_key: string; display_name: string }

export function BranchIndustries({ industries }: { industries: Industry[] }) {
  const [branches, setBranches] = useState<Branch[] | null>(null)
  const [map, setMap] = useState<Record<string, string[]>>({})
  const [error, setError] = useState("")
  useEffect(() => {
    Promise.all([fetch("/api/locations"), fetch("/api/locations/industries")])
      .then(async ([a, b]) => { if (!a.ok || !b.ok) throw new Error(); setBranches(await a.json()); setMap((await b.json()).industries) })
      .catch(() => setError("Branches could not be loaded."))
  }, [])
  const name = (k: string) => industries.find(i => i.industry_key === k)?.display_name ?? k
  async function save(id: string, f: FormData) {
    const keys = industries.filter(i => f.get(i.industry_key) === "on").map(i => i.industry_key)
    const r = await fetch(`/api/locations/${id}/industries`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ industries: keys.length === industries.length ? [] : keys }) })
    const d = await r.json().catch(() => ({}))
    if (!r.ok) throw new Error(d.error ?? "That could not be saved")
    setMap(m => ({ ...m, [id]: d.industries }))
  }
  if (error) return <div className="isx-body"><DeskEmpty title={error} text="Check your connection and open this tab again." /></div>
  if (!branches) return <div className="isx-body"><div className="isx-empty" role="status">Loading branches…</div></div>
  return (
    <DeskTable<Branch> rows={branches} rowKey={b => b.id} empty={<DeskEmpty art="gms" title="No branches yet" text="Add a branch first, then say what it works on."><Link href="/dashboard/settings/locations" className="g-btn g-btn-primary">Add a branch</Link></DeskEmpty>}
      columns={[
        { head: "Branch", cell: b => <Two a={b.name} b={b.address} /> },
        { head: "Works on", cls: "isx-keep", cell: b => <span className="isx-clip" style={{ display: "block" }}>{map[b.id]?.length ? map[b.id].map(name).join(", ") : "Everything the business does"}</span> },
        { head: "Action", cls: "isx-col-act isx-keep", cell: b => (
          <Action size="sm" label="Choose" icon={<Settings2 size={14} />} submitLabel="Save" hint={`What ${b.name} works on. Tick everything, or nothing, for no limit.`} run={f => save(b.id, f)}>
            <div className="afm-checks">{industries.map(i => <label key={i.industry_key} className="afm-check"><input type="checkbox" name={i.industry_key} defaultChecked={!map[b.id]?.length || map[b.id].includes(i.industry_key)} /> {i.display_name}</label>)}</div>
          </Action>) },
      ]} />
  )
}
