"use client"

import type React from "react"

import { useState, useRef, useEffect } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/navigation"
import Image from "next/image"
import Link from "next/link"
import type { DEFAULT_META } from "@/app/api/settings/route"
import {
  Briefcase, DollarSign, Globe, Mail, Car, Rocket, Bell, Users, CreditCard,
  Check, CheckCircle, ChevronRight, ImageIcon, Upload, Eye, EyeOff, Send, Receipt,
  ToggleLeft, Palette, ExternalLink, Video,
} from "lucide-react"
import { CctvSettings } from "./_cameras-settings"
import { TeamCredentials } from "./_team-credentials"
import type { LucideIcon } from "lucide-react"
import { Glyph } from "@/components/ui/glyph"
import { applyFont, applySkin, HEADING_FONT_OPTIONS, setDeviceFont, setDeviceSkin, type HeadingFont } from "@/lib/skin"
import { NumberInput } from "@/components/ui/number-input"
import { SettingsArt } from "./settings-art"
import { useModules } from "@/lib/module-context"
import { AddonSwitch } from "@/components/yard-addon/yard-addon"
import "./settings.css"

type Company = {
  id: string; name: string; slug: string; country: string | null; currency: string
  plan: string; logo: string | null; email: string | null
}
type Branding = { theme?: "classic" | "atmosphere"; headingFont?: HeadingFont; accent: string; cardRadius: number; density: "comfortable" | "compact" }
type Meta = typeof DEFAULT_META

type Section = { id: string; label: string; Icon: LucideIcon; desc: string }
const SECTIONS: Section[] = [
  { id: "company",       label: "Company Profile",     Icon: Briefcase,   desc: "Name, logo, contact information"      },
  { id: "finance",       label: "Finance & Invoicing",  Icon: DollarSign,  desc: "Currency, tax, invoice settings"       },
  { id: "localization",  label: "Localization",          Icon: Globe,       desc: "Country, timezone, date format"        },
  { id: "vehicles",      label: "Vehicles & Jobs",       Icon: Car,         desc: "Fuel types, mileage, check-in rules"   },
  { id: "notifications", label: "Notifications",         Icon: Bell,        desc: "Email alerts for system events"        },
  { id: "team",          label: "Team & Staff",          Icon: Users,       desc: "Licences for sign-off; roles in Hudumika" },
  { id: "branding",      label: "Branding",              Icon: Palette,     desc: "Accent, card corners and density"      },
  { id: "cameras",       label: "CCTV Cameras",          Icon: Video,       desc: "Set up, add and remove cameras"        },
  { id: "modules",       label: "Modules",               Icon: ToggleLeft,  desc: "Enable store, insurance and finance"   },
  { id: "billing",       label: "Billing & Plan",        Icon: CreditCard,  desc: "Subscription and payment history"      },
]

type ModuleKey = "enableMarketplace" | "enableInsurance" | "enableFinance"
const MODULES: { key: ModuleKey; name: string; icon: string; desc: string; href: string; open: string }[] = [
  { key: "enableMarketplace", name: "Store / Marketplace", icon: "ShoppingBag", href: "/dashboard/store", open: "Open Store",
    desc: "Sell spare parts and products. Manage products, categories and orders from a store dashboard." },
  { key: "enableInsurance", name: "Insurance", icon: "ShieldCheck", href: "/dashboard/insurance", open: "Open Insurance",
    desc: "Offer motor insurance to your customers. Track policies, premiums and claims in one place." },
  { key: "enableFinance", name: "Finance & Loans", icon: "Wallet", href: "/dashboard/store/finance", open: "Open Finance",
    desc: "Offer financing so customers can pay for vehicles, repairs or insurance premiums over time." },
]

/** Store shipping, returns and terms, edited in a popup; the Modules form saves them. */
function StoreSettingsPopup({ meta, currency, setM, onClose }: {
  meta: Meta; currency: string; setM: <K extends keyof Meta>(key: K, val: Meta[K]) => void; onClose: () => void
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [onClose])
  if (typeof document === "undefined") return null
  return createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal stm-modal" role="dialog" aria-modal="true" aria-label="Store settings">
        <div className="g-modal-header">
          <div className="g-modal-title">Store settings</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="stm-modal-body">
          <div className="stm-row">
            <div className="g-form-group">
              <label className="g-label" htmlFor="mod-shipping">Shipping</label>
              <select id="mod-shipping" className="g-select" value={meta.storeShipping} onChange={e => setM("storeShipping", e.target.value as Meta["storeShipping"])}>
                <option value="free">Always free</option>
                <option value="flat">Flat rate</option>
                <option value="pickup">Collection only</option>
              </select>
            </div>
            {meta.storeShipping === "flat" && (
              <div className="g-form-group">
                <label className="g-label" htmlFor="mod-ship-rate">Shipping rate ({currency})</label>
                <NumberInput id="mod-ship-rate" className="g-input" min="0" step="0.01" value={meta.storeShippingRate} onChange={e => setM("storeShippingRate", Number(e.target.value))} />
              </div>
            )}
          </div>
          <div className="g-form-group">
            <label className="g-label" htmlFor="mod-return">Return policy</label>
            <textarea id="mod-return" className="g-textarea" rows={3} value={meta.storeReturnPolicy} onChange={e => setM("storeReturnPolicy", e.target.value)} placeholder="e.g. Returns accepted within 7 days with original receipt." />
          </div>
          <div className="g-form-group">
            <label className="g-label" htmlFor="mod-terms">Terms at checkout</label>
            <textarea id="mod-terms" className="g-textarea" rows={3} value={meta.storeTerms} onChange={e => setM("storeTerms", e.target.value)} placeholder="Terms that appear at checkout." />
          </div>
          <p className="stm-note">Press Save changes on the Modules page to keep these.</p>
        </div>
        <div className="g-modal-footer">
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

function Toggle({ name, checked, onChange, ariaLabel }: {
  name: string; checked: boolean; onChange: (v: boolean) => void; ariaLabel?: string
}) {
  return (
    <div
      className="st-toggle"
      data-on={String(checked)}
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel ?? "Toggle setting"}
      title={ariaLabel ?? "Toggle setting"}
    >
      <input type="hidden" name={name} value={String(checked)} />
      <div className="st-toggle-knob" data-on={String(checked)} />
    </div>
  )
}

function ToggleRow({ label, desc, name, value, onChange }: {
  label: string; desc?: string; name: string; value: boolean; onChange: (v: boolean) => void
}) {
  return (
    <div className="st-toggle-row">
      <div>
        <div className="st-label">{label}</div>
        {desc && <div className="st-sub">{desc}</div>}
      </div>
      <Toggle name={name} checked={value} onChange={onChange} ariaLabel={label} />
    </div>
  )
}

function SectionHeader({ title, desc }: { title: string; desc: string }) {
  return (
    <div className="st-mb24 st-sec-head">
      <div className="st-sec-title">{title}</div>
      <div className="st-sec-desc">{desc}</div>
      <div className="st-divider" />
    </div>
  )
}

function SaveBar({ saving, saved, error }: { saving: boolean; saved: boolean; error?: string | null }) {
  return (
    <div className="st-save-bar">
      <button type="submit" className="g-btn g-btn-primary" disabled={saving}>
        <Check size={14} /> {saving ? "Saving…" : "Save Changes"}
      </button>
      {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 13, fontWeight: 600 }}>{error}</span>}
      {saved && (
        <span className="st-saved">
          <CheckCircle size={14} /> Saved successfully
        </span>
      )}
    </div>
  )
}

function LogoUpload({ currentLogo, onUploaded }: { currentLogo: string | null; onUploaded: (url: string) => void }) {
  const [preview, setPreview] = useState(currentLogo)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setError(""); setUploading(true)
    const fd = new FormData(); fd.append("file", file); fd.append("field", "logo")
    const res = await fetch("/api/settings/logo", { method: "POST", body: fd })
    setUploading(false)
    if (res.ok) {
      const { url } = await res.json()
      setPreview(url + "?t=" + Date.now())
      onUploaded(url)
    } else {
      const j = await res.json()
      setError(j.error ?? "Upload failed")
    }
  }

  return (
    <div className="st-mb24">
      <div className="g-label st-mb12">Company Logo</div>
      <div className="st-logo-row">
        <div className="st-logo-box">
          {preview
            ? <Image src={preview} alt="Logo" fill className="st-logo-img" unoptimized />
            : <ImageIcon size={32} className="st-logo-ph" />}
        </div>
        <div>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => inputRef.current?.click()} disabled={uploading}>
            <Upload size={13} /> {uploading ? "Uploading…" : "Upload Logo"}
          </button>
          <div className="st-logo-hint">PNG, JPG, SVG or WebP — max 2 MB. Shown on invoices and documents.</div>
          {error && <div className="st-logo-err">{error}</div>}
        </div>
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/jpg,image/webp,image/svg+xml" className="njc-hidden" onChange={handleFile} aria-label="Upload company logo" />
      </div>
      <div className="st-divider" />
    </div>
  )
}

function FaviconUpload({ currentUrl, onUploaded }: { currentUrl: string; onUploaded: (url: string) => void }) {
  const [preview, setPreview] = useState(currentUrl || "")
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState("")
  const inputRef = useRef<HTMLInputElement>(null)

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    setError(""); setUploading(true)
    const fd = new FormData(); fd.append("file", file); fd.append("field", "favicon")
    const res = await fetch("/api/settings/logo", { method: "POST", body: fd })
    setUploading(false)
    if (res.ok) {
      const { url } = await res.json()
      const versioned = url + "?t=" + Date.now()
      setPreview(versioned)
      onUploaded(url)
      let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
      if (!link) { link = document.createElement("link"); link.rel = "icon"; document.head.appendChild(link) }
      link.href = versioned
    } else {
      const j = await res.json()
      setError(j.error ?? "Upload failed")
    }
  }

  return (
    <div className="st-mb24">
      <div className="g-label st-mb12">Browser Favicon</div>
      <div className="st-logo-row">
        <div className="st-logo-box st-fav-box">
          {preview
            ? <img src={preview} alt="Favicon" className="st-fav-img" />
            : <Globe size={24} className="st-logo-ph" />}
        </div>
        <div>
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => inputRef.current?.click()} disabled={uploading}>
            <Upload size={13} /> {uploading ? "Uploading…" : "Upload Favicon"}
          </button>
          <div className="st-logo-hint">ICO, PNG or SVG — max 2 MB. Shown in browser tabs and bookmarks.</div>
          {error && <div className="st-logo-err">{error}</div>}
        </div>
        <input ref={inputRef} type="file" accept="image/png,image/jpeg,image/x-icon,image/svg+xml" className="njc-hidden" onChange={handleFile} aria-label="Upload favicon" />
      </div>
      <div className="st-divider" />
    </div>
  )
}

export function SettingsClient({ company, meta: initialMeta, branding: initialBranding, hudumikaUrl, canEdit }: { company: Company; meta: Meta; branding: Branding; hudumikaUrl: string; canEdit: boolean }) {
  const router = useRouter()
  const addonOn = useModules()
  const [active, setActive] = useState("company")
  // Deep link: /dashboard/settings?section=cameras (the GMS CCTV rail links here).
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("section")
    if (want && SECTIONS.some(s => s.id === want)) setActive(want)
  }, [])
  const contentRef = useRef<HTMLDivElement>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [saved, setSaved] = useState<string | null>(null)
  const [meta, setMeta] = useState<Meta>(initialMeta)
  const [error, setError] = useState<{ section: string; message: string } | null>(null)
  const [branding, setBranding] = useState<Branding>(initialBranding)
  const [storeOpen, setStoreOpen] = useState(false)

  // Live preview of the branding choice on this page (saved values apply app-wide on next load).
  useEffect(() => {
    const root = document.documentElement
    root.style.setProperty("--g-brand", branding.accent)
    root.style.setProperty("--g-card-radius", `${branding.cardRadius}px`)
    root.dataset.density = branding.density
  }, [branding])

  function setM<K extends keyof Meta>(key: K, val: Meta[K]) {
    setMeta(prev => ({ ...prev, [key]: val }))
  }

  async function saveSection(section: string, formData: FormData) {
    setSaving(section)
    const body: Record<string, string> = { section }
    formData.forEach((v, k) => { body[k] = v.toString() })
    setError(null)
    const res = await fetch("/api/settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
    setSaving(null)
    if (!res.ok) {
      setError({ section, message: (await res.json().catch(() => ({}))).error ?? "Couldn't save these settings" })
      return
    }
    if (section === "branding") router.refresh()
    setSaved(section)
    setTimeout(() => setSaved(null), 3000)
  }

  function handleSubmit(section: string) {
    return (e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault()
      saveSection(section, new FormData(e.currentTarget))
    }
  }

  const [logoFailed, setLogoFailed] = useState(false)
  const isSaving = (s: string) => saving === s
  const isSaved  = (s: string) => saved === s

  const CURRENCIES   = ["KES","USD","EUR","GBP","TZS","UGX","ZAR","NGN","GHS","RWF","ETB"]
  const TIMEZONES    = ["Africa/Nairobi","Africa/Lagos","Africa/Johannesburg","Africa/Cairo","Africa/Accra","Africa/Dar_es_Salaam","UTC","Europe/London","Europe/Paris","Asia/Dubai"]
  const DATE_FORMATS = ["DD/MM/YYYY","MM/DD/YYYY","YYYY-MM-DD","DD-MM-YYYY","D MMM YYYY"]
  const COUNTRIES = ["Kenya","Tanzania","Uganda","Rwanda","Ethiopia","Nigeria","Ghana","South Africa","Zimbabwe","Zambia","Other"]


  return (

    <div className="st-wrap stg">
      {/* ── Left nav ── */}
      <aside className="st-nav">
        <div className="st-nav-head">Settings · {company.name}</div>
        {SECTIONS.map(s => {
          const isActive = active === s.id
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => { setActive(s.id); contentRef.current?.scrollTo({ top: 0 }) }}
              className={`st-nav-btn${isActive ? " active" : ""}`}
            >
              <div className={`st-nav-icon${isActive ? " active" : ""}`}>
                <s.Icon size={18} />
              </div>
              <div className="st-nav-text">
                <div className="st-nav-label">{s.label}</div>
                <div className="st-nav-desc">{s.desc}</div>
              </div>
              <ChevronRight size={14} className="st-nav-chevron" />
            </button>
          )
        })}
      </aside>

      {/* ── Content ── */}
      <div ref={contentRef} className="st-content">
        {!canEdit && (
          <div className="st-info-blue st-mb20 st-span" role="status">
            You can view these settings. Only workspace admins can change them.
          </div>
        )}

        {/* ── Company Profile ── */}
        {active === "company" && (
          <div>
            <SectionHeader title="Company Profile" desc="Your workspace name, logo and country are your Hudumika workspace's, so invoices, Ondi sign-in and every Hudumika app show the same business." />
            <div className="st-billing-grid st-mb28">
              <div className="st-acct-card">
                <div className="st-acct-eyebrow">Workspace</div>
                <div style={{ display: "flex", alignItems: "center", gap: 14, marginTop: 8 }}>
                  {company.logo && !logoFailed
                    ? <img src={company.logo} alt={`${company.name} logo`} onError={() => setLogoFailed(true)} style={{ width: 56, height: 56, objectFit: "contain", borderRadius: 14, background: "var(--g-white)", border: "1px solid var(--g-border)" }} />
                    : <span className="vx-brand-mark" style={{ width: 56, height: 56, borderRadius: 16 }}><Image src="/gulax-icon.svg" alt="Gulax" width={28} height={28} unoptimized /></span>}
                  <div>
                    <div className="st-acct-name">{company.name}</div>
                    <div className="st-acct-email">{company.slug} · {company.country ?? "Country not set"} · {company.currency}</div>
                  </div>
                </div>
              </div>
            </div>
            <a href={`${hudumikaUrl}/workspace/settings`} className="g-btn g-btn-primary" target="_blank" rel="noreferrer">
              <ExternalLink size={15} /> Edit in Hudumika workspace settings
            </a>
          </div>
        )}

        {/* ── Finance & Invoicing ── */}
        {active === "finance" && (
          <form onSubmit={handleSubmit("finance")}>
            <SectionHeader title="Finance & Invoicing" desc="Control how invoices, quotes and job cards are numbered, taxed and displayed." />

            <div className="st-subsec st-mb12">Currency &amp; Tax</div>
            <div className="st-grid-2 st-mb28">
              <div className="g-form-group st-full">
                <div className="st-info-blue">
                  Amounts are in <strong>{company.currency}</strong> (your workspace country). VAT on workshop and store invoices
                  uses your FinOps default sales tax code, so it is set once in Hudumika ▸ FinOps ▸ Tax codes.
                </div>
              </div>
              <div className="g-form-group st-full">
                <div className="st-toggle-row">
                  <div>
                    <div className="st-label">Show Tax on Invoices</div>
                    <div className="st-sub">Display the tax line separately on generated invoices</div>
                  </div>
                  <Toggle name="showTaxOnInvoice" checked={meta.showTaxOnInvoice} onChange={v => setM("showTaxOnInvoice", v)} ariaLabel="Show Tax on Invoices" />
                </div>
              </div>
            </div>

            <div className="st-subsec st-mb12">Document Numbering</div>
            <div className="st-grid-3 st-mb28">
              <div className="g-form-group">
                <label className="g-label" htmlFor="fin-qt-prefix">Quote Prefix</label>
                <input id="fin-qt-prefix" className="g-input" name="quotePrefix" value={meta.quotePrefix} onChange={e => setM("quotePrefix", e.target.value)} placeholder="QT" />
                <div className="st-hint">e.g. {meta.quotePrefix}-0001</div>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="fin-jc-prefix">Job Card Prefix</label>
                <input id="fin-jc-prefix" className="g-input" name="jobCardPrefix" value={meta.jobCardPrefix} onChange={e => setM("jobCardPrefix", e.target.value)} placeholder="JC" />
                <div className="st-hint">e.g. {meta.jobCardPrefix}-0001</div>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="fin-due">Invoice Due Days</label>
                <NumberInput id="fin-due" className="g-input" name="invoiceDueDays" min="1" value={meta.invoiceDueDays} onChange={e => setM("invoiceDueDays", Number(e.target.value))} />
                <div className="st-hint">Days after issue date</div>
              </div>
            </div>

            <div className="st-subsec st-mb12">Document Footer Text</div>
            <div className="st-grid-2">
              <div className="g-form-group">
                <label className="g-label" htmlFor="fin-inv-footer">Invoice Footer / Terms</label>
                <textarea id="fin-inv-footer" className="g-textarea" name="invoiceFooter" rows={4} value={meta.invoiceFooter} onChange={e => setM("invoiceFooter", e.target.value)} />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="fin-qt-footer">Quote Footer / Terms</label>
                <textarea id="fin-qt-footer" className="g-textarea" name="quoteFooter" rows={4} value={meta.quoteFooter} onChange={e => setM("quoteFooter", e.target.value)} />
              </div>
            </div>
            <SaveBar saving={isSaving("finance")} saved={isSaved("finance")} error={error?.section === "finance" ? error.message : null} />
          </form>
        )}

        {/* ── Localization ── */}
        {active === "localization" && (
          <form onSubmit={handleSubmit("localization")}>
            <SectionHeader title="Localization" desc="Regional settings that affect date display, currency, and units throughout the system." />
            <div className="st-grid-2">
              <div className="g-form-group">
                <label className="g-label" htmlFor="loc-locale">Language</label>
                <select id="loc-locale" className="g-select" name="locale" value={meta.locale} onChange={e => setM("locale", e.target.value as Meta["locale"])}>
                  <option value="en">English</option>
                  <option value="sw">Kiswahili</option>
                  <option value="fr">Français</option>
                </select>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="loc-tz">Timezone</label>
                <select id="loc-tz" className="g-select" name="timezone" value={meta.timezone} onChange={e => setM("timezone", e.target.value)}>
                  {TIMEZONES.map(t => <option key={t} value={t}>{t.replace("_", " ")}</option>)}
                </select>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="loc-df">Date Format</label>
                <select id="loc-df" className="g-select" name="dateFormat" value={meta.dateFormat} onChange={e => setM("dateFormat", e.target.value)}>
                  {DATE_FORMATS.map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="loc-mileage">Mileage Unit</label>
                <select id="loc-mileage" className="g-select" name="mileageUnit" value={meta.mileageUnit} onChange={e => setM("mileageUnit", e.target.value as Meta["mileageUnit"])}>
                  <option value="km">Kilometres (km)</option>
                  <option value="miles">Miles (mi)</option>
                </select>
              </div>
            </div>
            <SaveBar saving={isSaving("localization")} saved={isSaved("localization")} error={error?.section === "localization" ? error.message : null} />
          </form>
        )}

        {/* ── Vehicles & Jobs ── */}
        {active === "vehicles" && (
          <form onSubmit={handleSubmit("vehicles")}>
            <SectionHeader title="Vehicles & Job Cards" desc="Default values and rules that apply when creating vehicles and opening job cards." />

            <div className="st-subsec st-mb12">Defaults</div>
            <div className="st-grid-2 st-mb28">
              <div className="g-form-group">
                <label className="g-label" htmlFor="veh-fuel">Default Fuel Type</label>
                <select id="veh-fuel" className="g-select" name="defaultFuelType" value={meta.defaultFuelType} onChange={e => setM("defaultFuelType", e.target.value)}>
                  {["Petrol","Diesel","Hybrid","Electric","LPG","CNG"].map(f => <option key={f} value={f}>{f}</option>)}
                </select>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="veh-mileage">Mileage Unit</label>
                <select id="veh-mileage" className="g-select" name="mileageUnit" value={meta.mileageUnit} onChange={e => setM("mileageUnit", e.target.value as Meta["mileageUnit"])}>
                  <option value="km">Kilometres (km)</option>
                  <option value="miles">Miles (mi)</option>
                </select>
              </div>
            </div>

            <div className="st-subsec st-mb12">Check-in Rules</div>
            <ToggleRow label="Require mileage at vehicle check-in" desc="Forces mechanics to enter the odometer reading when opening a job card" name="requireMileageOnCheckin" value={meta.requireMileageOnCheckin} onChange={v => setM("requireMileageOnCheckin", v)} />
            <ToggleRow label="Allow walk-in bookings (no customer required)" desc="Job cards can be created without linking to a registered customer" name="allowWalkinBooking" value={meta.allowWalkinBooking} onChange={v => setM("allowWalkinBooking", v)} />
            <ToggleRow label="Auto-generate job card numbers" desc="Automatically assign sequential numbers like JC-0001" name="autoGenerateJobNumber" value={meta.autoGenerateJobNumber} onChange={v => setM("autoGenerateJobNumber", v)} />
            <SaveBar saving={isSaving("vehicles")} saved={isSaved("vehicles")} error={error?.section === "vehicles" ? error.message : null} />
          </form>
        )}

        {/* ── Notifications ── */}
        {active === "notifications" && (
          <form onSubmit={handleSubmit("notifications")}>
            <SectionHeader title="Notifications" desc="Choose which events trigger email notifications to your team." />
            <div className="st-info-blue st-mb20">
              Notifications are sent to the company email:{" "}
              <strong>{company.email ?? "not set"}</strong>.{" "}
              <button type="button" className="st-notify-link" onClick={() => setActive("company")}>Update email →</button>
            </div>
            <ToggleRow label="New job card opened" desc="Alert when a new vehicle is checked in" name="notifyNewJob" value={meta.notifyNewJob} onChange={v => setM("notifyNewJob", v)} />
            <ToggleRow label="Job card completed" desc="Alert when a job card is marked as completed" name="notifyJobComplete" value={meta.notifyJobComplete} onChange={v => setM("notifyJobComplete", v)} />
            <ToggleRow label="Invoice paid" desc="Alert when a payment is received and an invoice is marked paid" name="notifyInvoicePaid" value={meta.notifyInvoicePaid} onChange={v => setM("notifyInvoicePaid", v)} />
            <ToggleRow label="Low stock alert" desc="Alert when a part quantity drops below its minimum stock level" name="notifyLowStock" value={meta.notifyLowStock} onChange={v => setM("notifyLowStock", v)} />
            <SaveBar saving={isSaving("notifications")} saved={isSaved("notifications")} error={error?.section === "notifications" ? error.message : null} />
          </form>
        )}

        {/* ── Team & Staff ── */}
        {active === "team" && (
          <div>
            <SectionHeader title="Team & Staff" desc="Who can do regulated sign-off, and where roles are managed." />
            <div className="st-info-blue st-mb20" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
              <span>
                <strong>Roles and access</strong> (owner, admin, mechanic, receptionist…) are assigned in your Hudumika workspace,
                so a person has the same access in every Hudumika app. Invite people there too.
              </span>
              <a href={`${hudumikaUrl}/workspace/team`} className="g-btn g-btn-sm g-btn-primary" target="_blank" rel="noreferrer">
                <ExternalLink size={14} /> Manage roles in Hudumika
              </a>
            </div>
            <TeamCredentials canEdit={canEdit} />
          </div>
        )}

        {/* ── Modules ── */}
        {active === "modules" && (
          <form onSubmit={handleSubmit("modules")} className="stm">
            <SectionHeader title="Modules" desc="Turn optional Gulax modules on or off. Save to apply." />

            <div className="stm-grid">
              {MODULES.map(mod => {
                const on = meta[mod.key]
                return (
                  <div key={mod.key} className={`stm-card${on ? " is-on" : ""}`}>
                    <div className="stm-top">
                      <span className="stm-ic"><Glyph name={mod.icon} size={22} /></span>
                      <div className="stm-text">
                        <div className="stm-name">{mod.name}</div>
                        <div className="stm-desc" title={mod.desc}>{mod.desc}</div>
                      </div>
                      <Toggle name={mod.key} checked={on} onChange={v => setM(mod.key, v)} ariaLabel={`Enable ${mod.name}`} />
                    </div>
                    <div className="stm-foot">
                      <span className="stm-state">{on ? "On" : "Off"}</span>
                      {on && mod.key === "enableMarketplace" && (
                        <button type="button" className="stm-link" onClick={() => setStoreOpen(true)}>Store settings</button>
                      )}
                      {on && <a href={mod.href} className="stm-link">{mod.open} →</a>}
                    </div>
                  </div>
                )
              })}
              {([
                ["yard", "Yard & Parking", "CarFront", "Bay map, check-ins and parking charges.", "/dashboard/yard", "Open Yard"],
                ["wash", "Wash Bays", "Droplets", "Wash lanes, bookings and prepaid packages.", "/dashboard/yard/wash", "Open Wash Bays"],
              ] as const).map(([key, name, icon, desc, href, open]) => (
                <div key={key} className={`stm-card${addonOn[key] ? " is-on" : ""}`}>
                  <div className="stm-top">
                    <span className="stm-ic"><Glyph name={icon} size={22} /></span>
                    <div className="stm-text">
                      <div className="stm-name">{name}</div>
                      <div className="stm-desc">{desc} A paid add-on: you see the price before it changes.</div>
                    </div>
                    {canEdit && <AddonSwitch addon={key} on={addonOn[key]} />}
                  </div>
                  <div className="stm-foot">
                    <span className="stm-state">{addonOn[key] ? "On" : "Off"}</span>
                    {addonOn[key] && <a href={href} className="stm-link">{open} →</a>}
                  </div>
                </div>
              ))}
              <div className="stm-card is-on">
                <div className="stm-top">
                  <span className="stm-ic"><Glyph name="Layers" size={22} /></span>
                  <div className="stm-text">
                    <div className="stm-name">Multi-Industry Operations</div>
                    <div className="stm-desc">Configure Automotive, Commercial, Marine, Generators &amp; Aviation packs in one workspace.</div>
                  </div>
                </div>
                <div className="stm-foot">
                  <span className="stm-state">Active</span>
                  <a href="/dashboard/industries" className="stm-link">Configure Industries →</a>
                </div>
              </div>
            </div>
            <input type="hidden" name="enableAnga" value="false" />

            {meta.enableMarketplace && (
              <div className="stm-store">
                <span className="stm-ic"><Glyph name="ShoppingBag" size={18} /></span>
                <dl className="stm-facts">
                  <div><dt>Shipping</dt><dd>{meta.storeShipping === "flat" ? `Flat ${company.currency} ${Number(meta.storeShippingRate || 0).toLocaleString("en-GB")}` : meta.storeShipping === "pickup" ? "Collection only" : "Always free"}</dd></div>
                  <div><dt>Return policy</dt><dd className={meta.storeReturnPolicy ? "" : "is-missing"} title={meta.storeReturnPolicy || undefined}>{meta.storeReturnPolicy || "Not set"}</dd></div>
                  <div><dt>Terms at checkout</dt><dd className={meta.storeTerms ? "" : "is-missing"} title={meta.storeTerms || undefined}>{meta.storeTerms || "Not set"}</dd></div>
                </dl>
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setStoreOpen(true)}>Edit</button>
                <input type="hidden" name="storeShipping" value={meta.storeShipping} />
                <input type="hidden" name="storeShippingRate" value={String(meta.storeShippingRate ?? 0)} />
                <input type="hidden" name="storeReturnPolicy" value={meta.storeReturnPolicy} />
                <input type="hidden" name="storeTerms" value={meta.storeTerms} />
              </div>
            )}
            <SaveBar saving={isSaving("modules")} saved={isSaved("modules")} error={error?.section === "modules" ? error.message : null} />
          </form>
        )}
        {storeOpen && (
          <StoreSettingsPopup meta={meta} currency={company.currency} setM={setM} onClose={() => setStoreOpen(false)} />
        )}

        {/* ── Branding ── */}
        {active === "branding" && (
          <form onSubmit={handleSubmit("branding")}>
            <SectionHeader title="Branding" desc="Make Gulax feel like your workshop. The gold Gulax defaults stay underneath; an accent must keep button text readable." />
            <fieldset className="gulax-theme-picker" disabled={!canEdit}>
              <legend className="g-label">Workspace theme</legend>
              {(["classic", "atmosphere"] as const).map(theme => (
                <label key={theme}>
                  <input type="radio" name="theme" value={theme} checked={(branding.theme ?? "classic") === theme}
                    onChange={() => {
                      setBranding(b => ({ ...b, theme }))
                      // Live preview; clears this device's sidebar override so the
                      // workspace default is what's shown and saved.
                      setDeviceSkin(null)
                      applySkin(theme)
                    }} />
                  {theme === "classic" ? "Gulax Classic" : "Atmosphere"}
                </label>
              ))}
            </fieldset>
            <fieldset className="gulax-theme-picker" disabled={!canEdit}>
              <legend className="g-label">Heading font (applies to all themes)</legend>
              {HEADING_FONT_OPTIONS.map(font => (
                <label key={font.id}>
                  <input
                    type="radio"
                    name="headingFont"
                    value={font.id}
                    checked={(branding.headingFont ?? "geist") === font.id}
                    onChange={() => {
                      setBranding(b => ({ ...b, headingFont: font.id }))
                      setDeviceFont(null)
                      applyFont(font.id)
                    }}
                  />
                  <span
                    className="g-font-preview-text"
                    style={{ "--preview-font": font.previewFamily, "--preview-weight": font.previewWeight } as React.CSSProperties}
                  >
                    {font.label}
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="st-grid-2">
              <div className="g-form-group">
                <label className="g-label" htmlFor="br-accent">Accent colour</label>
                <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                  <input id="br-accent" type="color" name="accent" value={branding.accent} onChange={e => setBranding(b => ({ ...b, accent: e.target.value }))}
                    style={{ width: 52, height: 44, borderRadius: 11, border: "1px solid var(--g-field-line)", background: "var(--g-field-bg)", padding: 4 }} />
                  <input className="g-input" aria-label="Accent hex value" value={branding.accent} onChange={e => setBranding(b => ({ ...b, accent: e.target.value }))} pattern="#[0-9a-fA-F]{6}" />
                </div>
                <div className="st-hint">Default #ff9900 (Gulax gold).</div>
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="br-radius">Card corners ({branding.cardRadius}px)</label>
                <input id="br-radius" type="range" name="cardRadius" min={8} max={24} step={1} value={branding.cardRadius}
                  onChange={e => setBranding(b => ({ ...b, cardRadius: Number(e.target.value) }))} style={{ width: "100%", accentColor: "#ff9900", minHeight: 44, "--fill": `${((branding.cardRadius - 8) / 16) * 100}%` } as React.CSSProperties} />
              </div>
              <div className="g-form-group">
                <label className="g-label" htmlFor="br-density">Display density</label>
                <select id="br-density" className="g-select" name="density" value={branding.density} onChange={e => setBranding(b => ({ ...b, density: e.target.value as Branding["density"] }))}>
                  <option value="comfortable">Comfortable (touch, iPad)</option>
                  <option value="compact">Compact (desktop)</option>
                </select>
              </div>
              <div className="g-form-group">
                <span className="g-label">Logo</span>
                <a href={`${hudumikaUrl}/workspace/settings`} className="g-btn g-btn-outline" target="_blank" rel="noreferrer"><ExternalLink size={15} /> Change logo in Hudumika</a>
              </div>
            </div>
            <div className="st-save-row" style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
              <button type="button" className="g-btn g-btn-ghost" onClick={() => setBranding({ accent: "#ff9900", cardRadius: 18, density: "comfortable" })}>Restore Gulax defaults</button>
            </div>
            <SaveBar saving={isSaving("branding")} saved={isSaved("branding")} error={error?.section === "branding" ? error.message : null} />
          </form>
        )}

        {/* ── CCTV Cameras ── */}
        {active === "cameras" && (
          <CctvSettings canEdit={canEdit} />
        )}

        {/* ── Billing & Plan ── */}
        {active === "billing" && (
          <div>
            <SectionHeader title="Billing & Plan" desc="Manage your subscription plan and view payment history." />
            <div className="st-billing-grid">
              <div className="st-plan-card">
                <div className="st-plan-eyebrow">Current Plan</div>
                <div className="st-plan-name" style={{ textTransform: "capitalize" }}>{company.plan}</div>
                <div className="st-plan-sub">Your Hudumika plan includes Gulax</div>
              </div>
              <div className="st-acct-card">
                <div className="st-acct-eyebrow">Account</div>
                <div className="st-acct-name">{company.name}</div>
                <div className="st-acct-email">{company.email ?? "No email set"}</div>
              </div>
            </div>
            <div className="st-billing-actions">
              <Link href="/dashboard/billing/plans" className="g-btn g-btn-primary">
                <Rocket size={14} /> View Plans &amp; Upgrade
              </Link>
              <Link href="/dashboard/billing" className="g-btn g-btn-outline">
                <Receipt size={14} /> Payment History
              </Link>
            </div>
          </div>
        )}

      </div>

      {/* ── Illustration and what each section changes ── */}
      <SettingsArt section={active} label={SECTIONS.find(s => s.id === active)?.label ?? "Settings"} Icon={SECTIONS.find(s => s.id === active)?.Icon ?? Briefcase} />
    </div>
  )
}
