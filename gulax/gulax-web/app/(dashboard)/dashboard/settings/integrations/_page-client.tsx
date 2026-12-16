"use client"

import { useCallback, useEffect, useMemo, useState } from "react"
import { createPortal } from "react-dom"
import { Header } from "@/components/layout/header"
import "./integrations.css"

type IntegrationItem = {
  app_key: string
  name: string
  group: string
  value: string
  entitled: boolean
  included_via_bundle: boolean
  configured: boolean
  health_summary: string
  status: string
  last_sync_at: string | null
  pending_count: number
  last_error: string | null
}

type CommercialOffer = {
  code: string
  name: string
  buyer_profile: string
  status: string
  base_price_monthly: number | string
  extra_seat_price: number | string
  extra_branch_price: number | string
  overage_message_rate: number | string
  currency: string
  included_apps: string[]
  is_addon: boolean
  is_sandbox_only: boolean
  projected_monthly_total: number
  subscription: { status: string; billing_cycle: string; extra_seats: number } | null
}

type OfferPreview = {
  code: string
  name: string
  currency: string
  billing_cycle: string
  can_activate: boolean
  charge_today: number
  next_invoice: number
  included_messages: number
  message_rate: number
  apps_already_held: string[]
  apps_added: string[]
  tax_note: string
}

type Capabilities = {
  can_workshop: boolean
  can_buy_marketplace: boolean
  can_sell_marketplace: boolean
  can_rent_equipment: boolean
  can_apply_finance: boolean
  can_underwrite_finance: boolean
  can_buy_insurance: boolean
  can_underwrite_insurance: boolean
  can_originate_dealer_sales: boolean
}

type Tab = "integrations" | "bundles" | "capabilities"
const PER_PAGE = 6

export default function IntegrationsClient({ axisUrl: initialAxisUrl }: { axisUrl?: string } = {}) {
  const [tab, setTab] = useState<Tab>("integrations")
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([])
  const [offers, setOffers] = useState<CommercialOffer[]>([])
  const [sandbox, setSandbox] = useState(false)
  const [sandboxNotice, setSandboxNotice] = useState("")
  const [canPurchase, setCanPurchase] = useState(false)
  const [caps, setCaps] = useState<Capabilities | null>(null)
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(0)
  const [extraSeats, setExtraSeats] = useState(0)
  const [extraBranches, setExtraBranches] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState("")
  const [err, setErr] = useState("")
  const [preview, setPreview] = useState<OfferPreview | null>(null)
  const [previewOffer, setPreviewOffer] = useState<CommercialOffer | null>(null)

  const load = useCallback(async () => {
    const [intR, offR, capR] = await Promise.all([
      fetch("/api/integrations").then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/api/ecosystem/offers?extra_seats=${extraSeats}&extra_branches=${extraBranches}`).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch("/api/ecosystem/capabilities").then(r => (r.ok ? r.json() : null)).catch(() => null),
    ])
    if (intR?.integrations) setIntegrations(intR.integrations)
    if (offR?.offers) {
      setOffers(offR.offers)
      setCanPurchase(Boolean(offR.can_purchase))
      setSandbox(Boolean(offR.sandbox))
      setSandboxNotice(offR.sandbox_notice || "")
    }
    if (capR?.capabilities) setCaps(capR.capabilities)
  }, [extraSeats, extraBranches])

  useEffect(() => { load() }, [load])

  const filteredIntegrations = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return integrations
    return integrations.filter(i =>
      i.name.toLowerCase().includes(q) || i.group.toLowerCase().includes(q) || i.value.toLowerCase().includes(q),
    )
  }, [integrations, search])

  const filteredOffers = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return offers
    return offers.filter(o => o.name.toLowerCase().includes(q) || o.buyer_profile.toLowerCase().includes(q))
  }, [offers, search])

  const activeList = tab === "integrations" ? filteredIntegrations : filteredOffers
  const totalPages = Math.max(1, Math.ceil(activeList.length / PER_PAGE))
  const curPage = Math.min(page, totalPages - 1)
  const visibleIntegrations = filteredIntegrations.slice(curPage * PER_PAGE, (curPage + 1) * PER_PAGE)
  const visibleOffers = filteredOffers.slice(curPage * PER_PAGE, (curPage + 1) * PER_PAGE)

  async function toggleIntegration(item: IntegrationItem) {
    setBusy(item.app_key); setErr(""); setMsg("")
    const nextStatus = item.status === "connected" || item.status === "configuring" ? "disconnected" : "connected"
    const res = await fetch(`/api/integrations/${item.app_key}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: nextStatus }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(null)
    if (!res?.ok) {
      setErr(data?.error || "Unable to update integration connection.")
      return
    }
    const resulting = data?.integration?.status ?? nextStatus
    setMsg(`${item.name}: ${resulting.replace(/_/g, " ")}.`)
    await load()
  }

  async function openOfferPreview(offer: CommercialOffer) {
    setBusy(offer.code); setErr(""); setMsg("")
    const res = await fetch(`/api/ecosystem/offers/${offer.code}/preview?extra_seats=${extraSeats}&extra_branches=${extraBranches}`).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(null)
    if (!res?.ok) {
      setErr(data?.error || "Unable to load bundle preview.")
      return
    }
    setPreviewOffer(offer)
    setPreview(data)
  }

  async function confirmActivateOffer() {
    if (!preview || !previewOffer) return
    setBusy(previewOffer.code); setErr(""); setMsg("")
    const res = await fetch(`/api/ecosystem/offers/${previewOffer.code}/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        extra_seats: extraSeats,
        extra_branches: extraBranches,
        confirm_charge: Number(preview.charge_today),
      }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(null)
    if (!res?.ok) {
      setErr(data?.error || "Unable to activate bundle.")
      return
    }
    setPreview(null)
    setPreviewOffer(null)
    setMsg(`${previewOffer.name} activated in billing sandbox.`)
    await load()
  }

  async function cancelOffer(offer: CommercialOffer) {
    setBusy(offer.code); setErr(""); setMsg("")
    const res = await fetch(`/api/ecosystem/offers/${offer.code}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(null)
    if (!res?.ok) {
      setErr(data?.error || "Unable to cancel bundle.")
      return
    }
    setMsg(`${offer.name} cancelled. Prior standalone entitlements remain intact.`)
    await load()
  }

  async function saveCapability(key: keyof Capabilities, val: boolean) {
    if (!caps) return
    setBusy(key); setErr(""); setMsg("")
    const res = await fetch("/api/ecosystem/capabilities", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ [key]: val }),
    }).catch(() => null)
    const data = await res?.json().catch(() => ({}))
    setBusy(null)
    if (!res?.ok) {
      setErr(data?.error || "Unable to update workspace capabilities.")
      return
    }
    setCaps({ ...caps, [key]: val })
    setMsg("Business capability updated.")
  }

  const CAP_ROWS: Array<[keyof Capabilities, string, string]> = [
    ["can_workshop", "Workshop & Service Operations", "Bookings, job cards, service plans, yard and wash."],
    ["can_buy_marketplace", "Buy on Shared Marketplace", "Search published parts across participating sellers and link to jobs."],
    ["can_sell_marketplace", "Sell on Shared Marketplace", "Publish catalogue listings, receive RFQs and fulfil orders."],
    ["can_rent_equipment", "Equipment & Tool Rentals", "Serialised rental reservations, deposits and handovers."],
    ["can_apply_finance", "Apply for Business & Asset Finance", "Submit applications and share verified sales summaries with lenders."],
    ["can_buy_insurance", "Buy Business & Asset Cover", "Request direct business cover for premises, stock, custody or fleet."],
    ["can_originate_dealer_sales", "Originate Dealer Sales", "Refer buyers to approved finance and insurance providers."],
    ["can_underwrite_finance", "Lender Underwriting Desk", "Requires verified finance provider onboarding."],
    ["can_underwrite_insurance", "Insurer Underwriting Desk", "Requires verified insurance provider onboarding."],
  ]

  const axisUrl = initialAxisUrl || `${(process.env.NEXT_PUBLIC_HUDUMIKA_WEB_URL ?? "http://localhost:5173").replace(/\/+$/, "")}/nexushr/employees`

  return (
    <>
      <Header
        title="Apps & Integrations"
        actions={
          <a href={axisUrl} target="_blank" rel="noreferrer" className="g-btn g-btn-outline g-btn-sm">
            Team in Axis ↗
          </a>
        }
      />
      <main className="g-main icx-main">
        <section className="g-card icx">
          <div className="icx-bar">
            <div className="icx-tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "integrations"} className={tab === "integrations" ? "is-on" : ""} onClick={() => { setTab("integrations"); setPage(0) }}>
                Integration Centre ({integrations.length})
              </button>
              <button type="button" role="tab" aria-selected={tab === "bundles"} className={tab === "bundles" ? "is-on" : ""} onClick={() => { setTab("bundles"); setPage(0) }}>
                Bundles ({offers.length})
              </button>
              <button type="button" role="tab" aria-selected={tab === "capabilities"} className={tab === "capabilities" ? "is-on" : ""} onClick={() => { setTab("capabilities"); setPage(0) }}>
                Business Capabilities
              </button>
            </div>
            <div className="icx-tools">
              {tab === "bundles" && (
                <div className="icx-calc">
                  <label>Extra seats <input type="number" min={0} max={500} value={extraSeats} onChange={e => setExtraSeats(Math.max(0, Number(e.target.value) || 0))} /></label>
                  <label>Extra branches <input type="number" min={0} max={100} value={extraBranches} onChange={e => setExtraBranches(Math.max(0, Number(e.target.value) || 0))} /></label>
                </div>
              )}
              {tab !== "capabilities" && (
                <input
                  type="search"
                  className="g-input icx-search"
                  placeholder={tab === "integrations" ? "Filter apps…" : "Filter bundles…"}
                  value={search}
                  onChange={e => { setSearch(e.target.value); setPage(0) }}
                />
              )}
            </div>
          </div>

          {(msg || err || (tab === "bundles" && sandboxNotice)) && (
            <div className={`icx-note${err ? " is-err" : ""}`}>
              <span>{err || msg || sandboxNotice}</span>
              {(msg || err) && (
                <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setMsg(""); setErr("") }}>Dismiss</button>
              )}
            </div>
          )}

          <div className="icx-body">
            {tab === "integrations" && (
              <div className="icx-grid">
                {visibleIntegrations.map(item => {
                  const isActive = item.status === "connected" || item.status === "configuring"
                  return (
                    <article key={item.app_key} className="icx-card">
                      <div className="icx-card-top">
                        <div>
                          <small>{item.group}</small>
                          <h3>{item.name}</h3>
                        </div>
                        <span className={`icx-status is-${item.status}`}>{item.status.replace(/_/g, " ")}</span>
                      </div>
                      <p>{item.value}</p>
                      <div className="icx-card-foot">
                        <small>{item.health_summary}</small>
                        {item.entitled ? (
                          <button
                            type="button"
                            className={`g-btn g-btn-sm ${isActive ? "g-btn-outline" : "g-btn-primary"}`}
                            disabled={busy === item.app_key}
                            onClick={() => toggleIntegration(item)}
                          >
                            {isActive ? "Disconnect" : "Connect"}
                          </button>
                        ) : (
                          <span className="icx-ro">Requires entitlement</span>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            )}

            {tab === "bundles" && (
              <div className="icx-grid">
                {visibleOffers.map(o => {
                  const active = o.subscription?.status === "active"
                  return (
                    <article key={o.code} className="icx-card">
                      <div className="icx-card-top">
                        <div>
                          <small>{o.buyer_profile} · {o.is_addon ? "Add-on" : "Bundle"}</small>
                          <h3>{o.name}</h3>
                        </div>
                        <span className={`icx-status ${active ? "is-connected" : "is-available"}`}>{active ? "Active" : sandbox ? "Sandbox" : "Sample"}</span>
                      </div>
                      <div className="icx-price">
                        <strong>{o.currency} {Number(o.projected_monthly_total).toLocaleString("en-GB")}</strong>
                        <small>/mo (base {Number(o.base_price_monthly).toLocaleString("en-GB")})</small>
                      </div>
                      <div className="icx-chips">
                        {(o.included_apps ?? []).slice(0, 6).map(a => <span key={a} className="icx-chip">{a}</span>)}
                      </div>
                      <div className="icx-card-foot">
                        <small>{sandbox ? "Billing sandbox · preview before confirming" : "Sample price · not on sale yet"}</small>
                        {canPurchase && sandbox ? (
                          active ? (
                            <button
                              type="button"
                              className="g-btn g-btn-outline g-btn-sm"
                              disabled={busy === o.code}
                              onClick={() => cancelOffer(o)}
                            >
                              Cancel
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="g-btn g-btn-primary g-btn-sm"
                              disabled={busy === o.code}
                              onClick={() => openOfferPreview(o)}
                            >
                              Preview &amp; Activate
                            </button>
                          )
                        ) : (
                          <span className="icx-ro">{sandbox ? "Owner / finance only" : "Prices only"}</span>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            )}

            {tab === "capabilities" && caps && (
              <div className="icx-cap-grid">
                {CAP_ROWS.map(([key, label, desc]) => (
                  <label key={key} className="icx-cap-row">
                    <div>
                      <strong>{label}</strong>
                      <small>{desc}</small>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(caps[key])}
                      disabled={busy === key}
                      onChange={e => saveCapability(key, e.target.checked)}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>

          {tab !== "capabilities" && totalPages > 1 && (
            <div className="icx-foot">
              <span>{activeList.length} items</span>
              <div className="icx-pager">
                <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curPage <= 0} onClick={() => setPage(p => Math.max(0, p - 1))}>Prev</button>
                <span>{curPage + 1} / {totalPages}</span>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={curPage >= totalPages - 1} onClick={() => setPage(p => Math.min(totalPages - 1, p + 1))}>Next</button>
              </div>
            </div>
          )}
        </section>
      </main>

      {preview && previewOffer && typeof document !== "undefined" && createPortal(
        <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) { setPreview(null); setPreviewOffer(null) } }}>
          <div className="g-modal icx-modal" role="dialog" aria-modal="true" aria-label="Confirm bundle activation">
            <div className="g-modal-header">
              <div className="g-modal-title">Confirm {preview.name}</div>
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setPreview(null); setPreviewOffer(null) }} aria-label="Close">✕</button>
            </div>
            <div className="icx-modal-body">
              <div className="icx-summary-grid">
                <div>
                  <small>Charge today ({preview.tax_note})</small>
                  <strong>{preview.currency} {Number(preview.charge_today).toLocaleString("en-GB")}</strong>
                </div>
                <div>
                  <small>Next {preview.billing_cycle} invoice</small>
                  <strong>{preview.currency} {Number(preview.next_invoice).toLocaleString("en-GB")}</strong>
                </div>
              </div>
              <div className="icx-modal-sec">
                <small>Apps added by this bundle</small>
                <div className="icx-chips">
                  {preview.apps_added.length > 0
                    ? preview.apps_added.map(a => <span key={a} className="icx-chip">{a}</span>)
                    : <span className="icx-ro">None (all apps already entitled)</span>}
                </div>
              </div>
              {preview.apps_already_held.length > 0 && (
                <div className="icx-modal-sec">
                  <small>Apps already held (preserved on cancellation)</small>
                  <div className="icx-chips">
                    {preview.apps_already_held.map(a => <span key={a} className="icx-chip">{a}</span>)}
                  </div>
                </div>
              )}
              <p className="icx-modal-note">
                Billing sandbox only — no real payment is taken. Confirming records an agreed sandbox charge of {preview.currency} {Number(preview.charge_today).toLocaleString("en-GB")}.
              </p>
            </div>
            <div className="g-modal-footer">
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => { setPreview(null); setPreviewOffer(null) }}>Cancel</button>
              <button
                type="button"
                className="g-btn g-btn-primary g-btn-sm"
                disabled={!preview.can_activate || busy === previewOffer.code}
                onClick={confirmActivateOffer}
              >
                {busy === previewOffer.code ? "Activating…" : `Confirm ${preview.currency} ${Number(preview.charge_today).toLocaleString("en-GB")}`}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
