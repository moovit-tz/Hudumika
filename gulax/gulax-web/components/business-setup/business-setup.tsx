"use client"

/** First sign-in: what kind of business this is, and for a garage, what it works on. Chosen once. */
import { useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { useSession } from "next-auth/react"
import { Check, Landmark, Shield, ShoppingBag, Truck, Wrench, type LucideIcon } from "lucide-react"
import { BUSINESS_LABEL, BUSINESS_TYPES, businessHome, type BusinessType } from "@/lib/business"
import "./business-setup.css"

const ICON: Record<BusinessType, LucideIcon> = { garage: Wrench, parts: ShoppingBag, dealer: Truck, finance: Landmark, insurance: Shield }
type Industry = { industry_key: string; display_name: string }

async function call(path: string, method: "GET" | "POST", body?: unknown) {
  const r = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "Something went wrong")
  return d
}

export function BusinessSetup() {
  const { update } = useSession()
  const [open, setOpen] = useState(false)
  const [type, setType] = useState<BusinessType | null>(null)
  const [step, setStep] = useState<"type" | "industries">("type")
  const [industries, setIndustries] = useState<Industry[]>([])
  const [picked, setPicked] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")

  // The server can't know the person already closed this today.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setOpen(!sessionStorage.getItem("gulax-setup-later")) }, [])
  if (!open) return null

  const later = () => { sessionStorage.setItem("gulax-setup-later", "1"); setOpen(false) }
  const run = async (f: () => Promise<void>) => { setBusy(true); setError(""); try { await f() } catch (e) { setError((e as Error).message) } finally { setBusy(false) } }
  const finish = async (t: BusinessType) => { await update({}); window.location.assign(businessHome(t)) }
  const chooseType = () => run(async () => {
    await call("/api/business", "POST", { business_type: type })
    if (type !== "garage") return finish(type!)
    setIndustries((await call("/api/gulax-v2/industries", "GET")).available_built_in ?? [])
    setStep("industries")
  })
  const chooseIndustries = () => run(async () => {
    await call("/api/gulax-v2/industries/configure", "POST", { industries: picked.map(k => ({ industry_key: k, is_enabled: true })), default_industry_key: picked[0] })
    await finish("garage")
  })

  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }}>
      <div className="g-modal bset" role="dialog" aria-modal="true" aria-labelledby="bset-title">
        <div className="bset-head">
          <h2 id="bset-title">{step === "type" ? "What does your business do?" : "What do you work on?"}</h2>
          <p>{step === "type" ? "Gulax shows you only what fits. This is chosen once; a second kind of business needs its own workspace." : "Job cards, forms and steps follow what you choose. The first one is your main one, and you can change these later."}</p>
        </div>
        <div className="bset-body">
          {step === "type" ? (
            <div className="bset-types" role="radiogroup" aria-labelledby="bset-title">
              {BUSINESS_TYPES.map(t => {
                const Icon = ICON[t]
                return (
                  <button key={t} type="button" role="radio" aria-checked={type === t} className={`bset-type${type === t ? " is-on" : ""}`} onClick={() => setType(t)}>
                    <Icon size={20} aria-hidden="true" /><span><strong>{BUSINESS_LABEL[t].name}</strong><small>{BUSINESS_LABEL[t].does}</small></span>
                  </button>
                )
              })}
            </div>
          ) : (
            <div className="bset-inds">
              {industries.map(i => {
                const at = picked.indexOf(i.industry_key)
                return <button key={i.industry_key} type="button" aria-pressed={at >= 0} className={`bset-ind${at >= 0 ? " is-on" : ""}`}
                  onClick={() => setPicked(v => at >= 0 ? v.filter(x => x !== i.industry_key) : [...v, i.industry_key])}>{at >= 0 && <Check size={14} />}{i.display_name}{at === 0 && <small>main</small>}</button>
              })}
            </div>
          )}
          {error && <p role="alert" className="bset-err">{error}</p>}
        </div>
        <div className="g-modal-footer">
          {step === "type" && <button type="button" className="g-btn g-btn-ghost" onClick={later} disabled={busy} style={{ marginRight: "auto" }}>Not now</button>}
          {step === "type"
            ? <button type="button" className="g-btn g-btn-primary" disabled={!type || busy} onClick={chooseType}>{busy ? "Saving…" : "Continue"}</button>
            : <button type="button" className="g-btn g-btn-primary" disabled={!picked.length || busy} onClick={chooseIndustries}>{busy ? "Saving…" : "Finish"}</button>}
        </div>
      </div>
    </div>, document.body)
}
