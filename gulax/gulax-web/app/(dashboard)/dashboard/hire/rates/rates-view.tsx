"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ImportButton } from "@/components/import/import-dialog"
import { ArrowLeft, CalendarDays, Clock, Gauge, Pencil, Plus, Search, Tag, X } from "lucide-react"
import { BASIS_LABEL, ROUNDING_LABEL, type HireRate } from "@/lib/data/hire-labels"
import { formatCurrency } from "@/lib/utils"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { Pager, useFit, usePaged } from "../_fit"
import { RateDialog, type RateAsset } from "./rate-form"
import "../hire-pages.css"

const ROW_H = 62
const BASIS_ICON = { day: CalendarDays, elapsed_hour: Clock, meter_hour: Gauge } as const

export function RatesView({ rates, assets, currency, manager, initialEdit }: {
  rates: HireRate[]; assets: RateAsset[]; currency: string; manager: boolean; initialEdit?: string
}) {
  const router = useRouter()
  const [q, setQ] = useState("")
  const [basis, setBasis] = useState("all")
  const [dialog, setDialog] = useState<{ editing: HireRate | null } | null>(null)
  const [toast, setToast] = useState<string | null>(null)
  const fit = useFit()

  // ?edit= (old links) opens that rate's popup after mount; the popup needs document.body.
  useEffect(() => {
    if (!initialEdit) return
    const r = rates.find(x => x.id === initialEdit)
    if (r && manager) setDialog({ editing: r })
    window.history.replaceState(null, "", window.location.pathname)
  }, [initialEdit, rates, manager])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 5000)
    return () => clearTimeout(t)
  }, [toast])

  const needle = q.trim().toLowerCase()
  const list = useMemo(() => rates.filter(r =>
    (basis === "all" || r.basis === basis) &&
    (!needle || `${r.asset_name} ${r.permanent_code}`.toLowerCase().includes(needle))), [rates, basis, needle])
  const paged = usePaged(list, Math.floor(fit.h / ROW_H))
  const units = new Set(rates.map(r => r.asset_id)).size

  return (
    <>
      <section className="g-card hcx" aria-label="Hire rate cards">
        <div className="hcx-head">
          <Link href="/dashboard/hire" className="hcx-back" aria-label="Back to hire"><ArrowLeft size={16} /></Link>
          <div className="hcx-title">
            <strong>Rate cards</strong>
            <small>{rates.length} rate{rates.length === 1 ? "" : "s"} on {units} unit{units === 1 ? "" : "s"} · a hire keeps the terms it started with</small>
          </div>
          {manager && <div className="hcx-acts"><ImportButton kind="equipment" className="g-btn g-btn-outline g-btn-sm" onImported={() => router.refresh()} /><button type="button" className="g-btn g-btn-primary g-btn-sm" aria-haspopup="dialog" onClick={() => setDialog({ editing: null })}><Plus size={14} /> Add a rate</button></div>}
        </div>

        <div className="hcx-bar">
          <label className="hcx-search">
            <Search size={15} aria-hidden="true" />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search unit or code" aria-label="Search rates" />
          </label>
          <select className="g-select hcx-select" value={basis} onChange={e => setBasis(e.target.value)} aria-label="Charged by">
            <option value="all">Every basis</option>
            {Object.entries(BASIS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </div>

        <div className="hcx-list" ref={fit.ref}>
          {list.length === 0 ? (
            <div className="hcx-empty">
              <span className="hcx-empty-art"><Tag size={34} /></span>
              <strong>{rates.length === 0 ? "No rates yet" : "No rate matches"}</strong>
              <span>{rates.length === 0 ? "Give a unit a rate to start hiring it out." : "Clear the search or pick another basis."}</span>
            </div>
          ) : paged.slice.map(r => {
            const Icon = BASIS_ICON[r.basis] ?? Tag
            const unit = r.basis === "day" ? "day" : "hour"
            return (
              <div key={r.id} className="hcx-row">
                <span className="hcx-ic is-brand" aria-hidden="true"><Icon size={15} /></span>
                <span className="hcx-two">
                  <strong>{r.asset_name}</strong>
                  <small>{r.permanent_code} · {BASIS_LABEL[r.basis]} · min {r.minimum_units > 0 ? `${r.minimum_units} ${unit}${Number(r.minimum_units) === 1 ? "" : "s"}` : "none"} · {ROUNDING_LABEL[r.rounding] ?? r.rounding}</small>
                </span>
                <span className="hcx-cell">Late {formatCurrency(r.late_rate, r.currency)} after {r.grace_minutes} min</span>
                <span className="hcx-num"><b>{formatCurrency(r.rate, r.currency)}</b><small>per {unit} · deposit {r.deposit_amount > 0 ? formatCurrency(r.deposit_amount, r.currency) : "none"}</small></span>
                {manager && (
                  <span className="hcx-row-acts">
                    <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-haspopup="dialog" aria-label={`Edit the rate for ${r.asset_name}`} onClick={() => setDialog({ editing: r })}><Pencil size={14} /></button>
                    <DeleteRecordButton endpoint={`/api/hire/rates/${r.id}`} label="Remove" confirmText={`Stop offering ${r.asset_name} ${BASIS_LABEL[r.basis].toLowerCase()}? Running hires keep it.`} />
                  </span>
                )}
              </div>)
          })}
          {list.length > 0 && (
            <div className="hcx-fill" aria-hidden="true">
              <div className="hcx-fill-in">
                <span className="hcx-fill-art"><Tag size={38} strokeWidth={1.6} /></span>
                <strong>One rate per unit and basis</strong>
                <span>A unit can be hired by the day, by the clock hour or by engine hours, each with its own deposit and late rate.</span>
              </div>
            </div>
          )}
        </div>

        <div className="hcx-foot">
          <span>{list.length} shown · changing a rate never reprices a running hire</span>
          <Pager page={paged.page} pages={paged.pages} setPage={paged.setPage} label="rates" />
        </div>

        {toast && (
          <div className="hcx-toast" role="status">
            <span>{toast}</span>
            <button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button>
          </div>
        )}
      </section>

      {dialog && (
        <RateDialog assets={assets} currency={currency} editing={dialog.editing} onClose={() => setDialog(null)}
          onSaved={text => { setDialog(null); setToast(text); router.refresh() }} />
      )}
    </>
  )
}
