"use client"

import { Save, Globe, EyeOff, Plus, Upload, Archive, UserPlus } from "lucide-react"
import { Action, Field, Text, Select, str, numOf, optional } from "@/components/market/action-form"
import { COVER_CLASS_LABEL } from "@/components/market/options"
import { im } from "../_call"

type Provider = { display_name: string; kind: string; jurisdictions: string[]; licence_ref: string | null; contact_email: string | null; contact_phone: string | null } | null
const CLASSES = Object.keys(COVER_CLASS_LABEL)

export function ProviderForm({ provider }: { provider: Provider }) {
  return (
    <Action modal size="sm" label={provider ? "Edit profile" : "Set up as an insurer"} icon={<Save size={15} />} variant={provider ? "outline" : "primary"} submitLabel="Save"
      hint="A new or changed licence goes to the platform for verification before you appear in the marketplace."
      run={f => im("PUT", "provider", { display_name: str(f, "name"), kind: str(f, "kind"), licence_ref: optional(f, "licence"), contact_email: optional(f, "email"), contact_phone: optional(f, "phone"),
        jurisdictions: str(f, "jur").split(",").map(x => x.trim().toUpperCase()).filter(Boolean) })}>
      <Field label="Name buyers see" name="name" defaultValue={provider?.display_name} required minLength={2} maxLength={200} />
      <Select label="Kind" name="kind" defaultValue={provider?.kind} options={[["insurer", "Insurer"], ["takaful", "Takaful operator"], ["mutual", "Mutual"], ["other", "Other"]]} />
      <Field label="Licence reference" name="licence" defaultValue={provider?.licence_ref ?? undefined} maxLength={120} />
      <Field label="Countries (ISO codes, comma-separated)" name="jur" placeholder="TZ, KE" defaultValue={provider?.jurisdictions?.join(", ")} />
      <Field label="Contact email" name="email" type="email" defaultValue={provider?.contact_email ?? undefined} />
      <Field label="Contact phone" name="phone" defaultValue={provider?.contact_phone ?? undefined} maxLength={40} />
    </Action>
  )
}

export function PublishToggle({ published }: { published: boolean }) {
  return published
    ? <Action modal size="sm" label="Hide from marketplace" icon={<EyeOff size={15} />} variant="ghost" submitLabel="Hide" hint="Buyers stop seeing your products. Quotes and policies already given are not affected." run={() => im("POST", "provider/publish", { publish: false })} />
    : <Action modal size="sm" label="Show in marketplace" icon={<Globe size={15} />} variant="primary" submitLabel="Publish" hint="Every business on Gulax can see your published cover and apply." run={() => im("POST", "provider/publish", { publish: true })} />
}

/** "key | label | rate% | flat" per line, e.g. "pvt | Political violence | 0.25 |". */
function parseAddons(text: string) {
  return text.split("\n").map(l => l.trim()).filter(Boolean).map(l => {
    const [key, label, rate, flat] = l.split("|").map(x => x.trim())
    return { key, label, ...(rate ? { rate_pct: Number(rate) } : {}), ...(flat ? { flat: Number(flat) } : {}) }
  })
}
function parseLimits(text: string) {
  return text.split("\n").map(l => l.trim()).filter(Boolean).map(l => { const [label, amount] = l.split("|").map(x => x.trim()); return { label, amount: Number(amount) } })
}

export function NewProduct() {
  return (
    <Action size="sm" label="New product or version" icon={<Plus size={15} />} variant="primary" submitLabel="Save as draft"
      hint="Using an existing key makes a new version; publishing it withdraws the previous one. Quotes already given keep their own terms."
      run={f => im("POST", "products", {
        product_key: str(f, "key"), name: str(f, "name"), line: str(f, "line"), cover_type: str(f, "cover"), currency: str(f, "currency").toUpperCase(),
        asset_classes: CLASSES.filter(c => f.get(`class_${c}`) === "on"), min_sum_insured: numOf(f, "min"), max_sum_insured: numOf(f, "max"),
        base_rate_pct: numOf(f, "rate"), min_premium: numOf(f, "min_premium"), policy_fee: numOf(f, "fee"), levy_pct: numOf(f, "levy"),
        excess_pct: numOf(f, "excess_pct"), excess_min: numOf(f, "excess_min"), term_months: numOf(f, "term"), quote_valid_days: numOf(f, "valid"),
        addons: parseAddons(str(f, "addons")), limits: parseLimits(str(f, "limits")), exclusions: str(f, "exclusions").split("\n").map(x => x.trim()).filter(Boolean),
        required_documents: str(f, "line") === "motor" ? ["national_id", "logbook"] : ["national_id"], terms_text: str(f, "terms"),
      })}
      steps={[
        { label: "What it covers", content: <>
          <div className="afm-grid">
            <Field label="Product key (lower-case, stable across versions)" name="key" pattern="[a-z0-9-]{3,60}" required />
            <Field label="Name" name="name" required minLength={3} maxLength={200} />
            <Select label="Line" name="line" options={[["motor", "Motor"], ["shop_stock", "Shop stock"], ["tools_equipment", "Tools and equipment"], ["garage_premises", "Building"], ["customer_custody", "Customers' vehicles in care"], ["garage_liability", "Liability"], ["business_interruption", "Lost income"], ["hired_equipment", "Hired-out equipment"], ["plant", "Plant and machinery"], ["marine", "Marine"], ["aviation", "Aviation"], ["goods_in_transit", "Goods in transit"], ["other", "Other"]]} />
            <Select label="Cover" name="cover" options={[["comprehensive", "Comprehensive"], ["tpft", "Third party, fire and theft"], ["tpo", "Third party only"], ["act_only", "Act only"]]} />
          </div>
          <fieldset className="afm-checks"><legend className="g-label">Asset classes it covers</legend>
            {CLASSES.map(c => <label key={c} className="afm-check"><input type="checkbox" name={`class_${c}`} /> {COVER_CLASS_LABEL[c]}</label>)}
          </fieldset>
        </> },
        { label: "Pricing", content: (
          <div className="afm-grid">
            <Field label="Currency" name="currency" defaultValue="TZS" minLength={3} maxLength={3} required />
            <Field label="Min sum insured" name="min" type="number" min={0} defaultValue={0} required />
            <Field label="Max sum insured" name="max" type="number" min={1} required />
            <Field label="Rate % of sum insured" name="rate" type="number" step="0.0001" min={0} max={100} required />
            <Field label="Minimum premium" name="min_premium" type="number" min={0} defaultValue={0} />
            <Field label="Policy fee" name="fee" type="number" min={0} defaultValue={0} />
            <Field label="Levy %" name="levy" type="number" step="0.001" min={0} max={20} defaultValue={0} />
            <Field label="Excess %" name="excess_pct" type="number" step="0.001" min={0} max={100} defaultValue={0} />
            <Field label="Minimum excess" name="excess_min" type="number" min={0} defaultValue={0} />
            <Field label="Term (months)" name="term" type="number" min={1} max={36} defaultValue={12} />
            <Field label="Quotes valid (days)" name="valid" type="number" min={1} max={90} defaultValue={14} />
          </div>
        ) },
        { label: "Add-ons, limits & wording", content: <>
          <div className="afm-grid">
            <Text label="Add-ons: key | label | rate % | flat amount" name="addons" placeholder={"pvt | Political violence | 0.25 |\nglass | Windscreen | | 50000"} />
            <Text label="Limits: label | amount" name="limits" placeholder="Third-party property | 10000000" />
          </div>
          <Text label="Exclusions, one per line" name="exclusions" />
          <Text label="Policy wording (bound into every quote of this version)" name="terms" required minLength={20} maxLength={20000} />
        </> },
      ]} />
  )
}

export function ProductAction({ id, action }: { id: string; action: "publish" | "withdraw" }) {
  return action === "publish"
    ? <Action modal size="sm" label="Publish" icon={<Upload size={14} />} submitLabel="Publish" hint="Buyers can apply from now on. A previous version with the same key is withdrawn." run={() => im("POST", `products/${id}/publish`, {})} />
    : <Action modal size="sm" label="Withdraw" icon={<Archive size={14} />} variant="ghost" submitLabel="Withdraw" hint="Stops new quotes; quotes already given stay valid until they expire." run={() => im("POST", `products/${id}/withdraw`, {})} />
}

export function AuthoriseDistributor() {
  return (
    <Action modal size="sm" label="Add a broker" icon={<UserPlus size={15} />} variant="primary" submitLabel="Save"
      run={f => im("POST", "distributors", { distributor_workspace: str(f, "slug"), role: str(f, "role"), commission_pct: numOf(f, "commission"), may_collect_premium: f.get("collect") === "on", status: str(f, "status") })}>
      <Field label="Their workspace address" name="slug" required minLength={2} maxLength={100} />
      <Select label="Role" name="role" options={[["referrer", "Referrer"], ["agent", "Agent"], ["broker", "Broker"]]} />
      <Field label="Commission %" name="commission" type="number" step="0.001" min={0} max={50} defaultValue={0} />
      <label style={{ display: "flex", gap: 8 }}><input type="checkbox" name="collect" /> May collect premium and remit it to us</label>
      <Select label="Status" name="status" options={[["active", "Active"], ["suspended", "Suspended"], ["revoked", "Revoked"]]} />
    </Action>
  )
}
