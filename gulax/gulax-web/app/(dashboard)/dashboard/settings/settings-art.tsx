"use client"

/**
 * The right-hand panel on Settings: a drawn scene for the open section (theme colours only, so it
 * suits Classic / Atmosphere, light / dark) and three plain notes on what that section changes.
 */
import type { LucideIcon } from "lucide-react"

const NOTES: Record<string, { lede: string; points: string[] }> = {
  company: {
    lede: "One business, everywhere.",
    points: ["Name, logo and country come from your Hudumika workspace.", "Invoices, sign-in and every Hudumika app show the same details.", "Change them once in Hudumika and Gulax follows."],
  },
  finance: {
    lede: "How money is written down.",
    points: ["Numbering for invoices, quotes and job cards.", "VAT uses your FinOps default sales tax code.", "Set how many days customers have to pay."],
  },
  localization: {
    lede: "Your clock, your calendar.",
    points: ["Pick your country and time zone.", "Date format shows on screens and documents.", "Choose how dates are written."],
  },
  vehicles: {
    lede: "How a car comes in.",
    points: ["Fuel types and mileage units for check-in.", "Check-in rules for every new job card.", "Set once; every new job card starts from them."],
  },
  notifications: {
    lede: "Who hears about what.",
    points: ["Email alerts for new jobs, approvals and payments.", "Each alert can be switched off on its own.", "Changes apply to new events from now on."],
  },
  team: {
    lede: "Who can sign off work.",
    points: ["Licences and certificates needed to sign off.", "Roles and sign-in are managed in Hudumika.", "Keep licence numbers and expiry dates up to date."],
  },
  branding: {
    lede: "Make it look like yours.",
    points: ["Theme, accent colour and heading font.", "Card corners and how compact screens are.", "Preview here; saving applies it for everyone."],
  },
  cameras: {
    lede: "Eyes on the yard.",
    points: ["Add cameras by stream address.", "Choose which show on the CCTV wall.", "Remove a camera you no longer use."],
  },
  modules: {
    lede: "Only what you use.",
    points: ["Turn the store, insurance and finance on or off.", "Hidden modules leave the menu, not your data.", "Turn one back on and everything is still there."],
  },
  billing: {
    lede: "Your plan.",
    points: ["Your Hudumika plan includes Gulax.", "See the plans and upgrade when you need more.", "Payment history lives under Billing."],
  },
}

export function SettingsArt({ section, label, Icon }: { section: string; label: string; Icon: LucideIcon }) {
  const n = NOTES[section] ?? NOTES.company
  return (
    <aside className="stg-aside" aria-label={`About ${label}`}>
      <div className="stg-art" aria-hidden="true">
        <svg viewBox="0 0 300 200" className="stg-art-svg">
          <circle cx="250" cy="34" r="22" className="stg-p-soft" />
          <circle cx="40" cy="160" r="30" className="stg-p-soft" />
          {/* back window */}
          <rect x="54" y="30" width="170" height="118" rx="14" className="stg-p-card is-back" />
          {/* front window */}
          <rect x="82" y="54" width="180" height="124" rx="14" className="stg-p-card" />
          <rect x="82" y="54" width="180" height="24" rx="12" className="stg-p-bar" />
          <circle cx="98" cy="66" r="3.5" className="stg-p-dot" />
          <circle cx="110" cy="66" r="3.5" className="stg-p-dot" />
          <circle cx="122" cy="66" r="3.5" className="stg-p-dot" />
          {/* rows: label + switch */}
          <rect x="98" y="96" width="70" height="7" rx="3.5" className="stg-p-line" />
          <rect x="216" y="93" width="30" height="14" rx="7" className="stg-p-switch is-on" />
          <circle cx="239" cy="100" r="5" className="stg-p-knob" />
          <rect x="98" y="120" width="90" height="7" rx="3.5" className="stg-p-line" />
          <rect x="216" y="117" width="30" height="14" rx="7" className="stg-p-switch" />
          <circle cx="223" cy="124" r="5" className="stg-p-knob" />
          <rect x="98" y="144" width="58" height="7" rx="3.5" className="stg-p-line" />
          <rect x="198" y="140" width="48" height="16" rx="8" className="stg-p-btn" />
          {/* sparkles */}
          <path d="M34 54l4 10 10 4-10 4-4 10-4-10-10-4 10-4z" className="stg-p-spark" />
          <path d="M270 150l3 7 7 3-7 3-3 7-3-7-7-3 7-3z" className="stg-p-spark" />
        </svg>
        <span className="stg-art-badge"><Icon size={26} /></span>
      </div>
      <div className="stg-notes">
        <strong>{n.lede}</strong>
        <ul>
          {n.points.map(p => <li key={p}>{p}</li>)}
        </ul>
      </div>
    </aside>
  )
}
