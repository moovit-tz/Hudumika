"use client"

/** Checkout: how each seller delivers, how to pay, who receives. Prices come from the sellers' records as they are now. */
import { useEffect, useState } from "react"
import { Trash2 } from "lucide-react"
import { Two } from "@/components/market/desk"
import { Popup } from "@/components/market/shelf"
import { Field, Select } from "@/components/market/action-form"
import { money, num, send, type JobCard, type Listing, type Mode } from "./_market"

export type CartLine = { listing: Listing; quantity: number }
type Option = { mode: Mode; fee: number; available: boolean; reason: string | null; address: string | null; offices: { id: string; name: string }[] }
type Group = { seller_tenant_id: string; seller_name: string; currency: string; total: number; delivery_options: Option[]; allow_pay_on_delivery: boolean; payment_instructions: string | null; problems: string[] }
type Choice = { mode: Mode; dest_office_id?: string; address?: string }

const MODE: Record<Mode, string> = { collection: "Collect it", tuma_parcel: "Tuma parcel", seller_delivery: "Seller delivers" }
const METHODS: [string, string][] = [["bank", "Bank transfer"], ["mpesa", "M-Pesa"], ["tigopesa", "Tigo Pesa"], ["airtel", "Airtel Money"], ["halotel", "Halotel"]]

export function Checkout({ cart, setCart, jobs, name, onClose, onPlaced }: {
  cart: CartLine[]; setCart: (c: CartLine[]) => void; jobs: JobCard[]; name: string; onClose: () => void; onPlaced: (message: string) => void
}) {
  const [choice, setChoice] = useState<Record<string, Choice>>({})
  const [groups, setGroups] = useState<Group[]>([])
  const [method, setMethod] = useState("bank")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  // One key per checkout, so a double click places one order.
  const [key] = useState(() => crypto.randomUUID())
  const asked = JSON.stringify({ items: cart.map(c => ({ listing_id: c.listing.id, quantity: c.quantity })),
    fulfilments: Object.entries(choice).filter(([s]) => cart.some(c => c.listing.seller_tenant_id === s)).map(([seller_tenant_id, c]) => ({ seller_tenant_id, ...c, address: c.address?.trim() || undefined })) })

  useEffect(() => {
    let gone = false
    const t = setTimeout(() => send<{ groups: Group[] }>("POST", "/api/marketplace/cart", JSON.parse(asked)).then(r => {
      if (gone) return
      setGroups(r.groups); setError("")
      // Start each seller on the first way of delivering they really offer.
      setChoice(c => {
        const next = { ...c }
        for (const g of r.groups) if (!next[g.seller_tenant_id]) {
          const o = g.delivery_options.find(x => x.available)
          if (o) next[g.seller_tenant_id] = { mode: o.mode, dest_office_id: o.offices[0]?.id }
        }
        return Object.keys(next).length === Object.keys(c).length ? c : next
      })
    }).catch(e => { if (!gone) { setGroups([]); setError((e as Error).message) } }), 250)
    return () => { gone = true; clearTimeout(t) }
  }, [asked])

  const pod = groups.length > 0 && groups.every(g => g.allow_pay_on_delivery)
  const methods: [string, string][] = pod ? [...METHODS, ["pay_on_delivery", "Pay on delivery"]] : METHODS
  const problems = groups.flatMap(g => [...g.problems, ...(g.delivery_options.some(o => o.available) ? [] : [`${g.seller_name} has no way of delivering this order`])])
  const total = groups.reduce((s, g) => s + g.total, 0)

  async function place(f: FormData) {
    setBusy(true); setError("")
    const s = (k: string) => String(f.get(k) ?? "").trim() || undefined
    try {
      const r = await send<{ orders: { order_number: string }[] }>("POST", "/api/marketplace/orders", {
        request_key: key, fulfilments: JSON.parse(asked).fulfilments, items: cart.map(c => ({ listing_id: c.listing.id, quantity: c.quantity, expected_unit_price: num(c.listing.price) })),
        recipient_name: s("name"), recipient_phone: s("phone"), payment_method: method, payment_reference: method === "pay_on_delivery" ? undefined : s("reference"), job_card_id: s("job"),
      })
      onPlaced(`${r.orders.map(o => o.order_number).join(", ")} placed. The seller is holding the stock`)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  return (
    <Popup title="Checkout" wide onClose={onClose}>
      <form className="afm-step" onSubmit={e => { e.preventDefault(); void place(new FormData(e.currentTarget)) }}>
        <div className="mkh-lines">
          {cart.map(c => (
            <div key={c.listing.id}>
              <Two a={c.listing.title} b={`${c.listing.seller_name} · ${money(c.listing.price, c.listing.currency)}`} />
              <input className="g-input mkh-qty" type="number" min={c.listing.min_order_qty || 1} aria-label={`Quantity of ${c.listing.title}`} value={c.quantity}
                onChange={e => setCart(cart.map(x => x === c ? { ...x, quantity: Math.max(1, num(e.target.value)) } : x))} />
              <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label={`Remove ${c.listing.title}`} onClick={() => { const rest = cart.filter(x => x !== c); setCart(rest); if (!rest.length) onClose() }}><Trash2 size={14} /></button>
            </div>
          ))}
        </div>
        {groups.map(g => {
          const c = choice[g.seller_tenant_id]
          const opt = g.delivery_options.find(o => o.mode === c?.mode)
          const set = (v: Partial<Choice>) => setChoice(x => ({ ...x, [g.seller_tenant_id]: { ...x[g.seller_tenant_id], ...v } as Choice }))
          return (
            <div key={g.seller_tenant_id} className="afm-grid">
              <Select label={`Delivery from ${g.seller_name}`} value={c?.mode ?? ""} onChange={e => { const o = g.delivery_options.find(x => x.mode === e.target.value)!; set({ mode: o.mode, dest_office_id: o.offices[0]?.id, address: undefined }) }}
                options={g.delivery_options.filter(o => o.available).map(o => [o.mode, `${MODE[o.mode]}${o.fee ? ` · ${money(o.fee, g.currency)}` : ""}`])} />
              {c?.mode === "tuma_parcel" && opt && <Select label="Collect from Tuma office" value={c.dest_office_id ?? ""} onChange={e => set({ dest_office_id: e.target.value })} options={opt.offices.map(o => [o.id, o.name])} />}
              {c?.mode === "seller_delivery" && <Field label="Delivery address" required maxLength={500} value={c.address ?? ""} onChange={e => set({ address: e.target.value })} />}
              {c?.mode === "collection" && opt?.address && <p className="afm-hint" style={{ alignSelf: "end" }}>Collect from {opt.address}</p>}
            </div>
          )
        })}
        <div className="afm-grid">
          <Field label="Who receives it" name="name" required maxLength={200} defaultValue={name} />
          <Field label="Phone" name="phone" type="tel" required minLength={6} maxLength={40} placeholder="+255 7…" />
          <Select label="For a job card (optional)" name="job" options={[["", "Workshop stock"], ...jobs.map(j => [j.id, [j.job_number ?? j.id.slice(0, 8), j.vehicle_plate].filter(Boolean).join(" · ")] as [string, string])]} />
        </div>
        <div className="afm-grid">
          <Select label="Pay with" value={method} onChange={e => setMethod(e.target.value)} options={methods} />
          {method !== "pay_on_delivery" && <Field label="Payment reference (can come later)" name="reference" maxLength={120} />}
        </div>
        {method !== "pay_on_delivery" && groups.filter(g => g.payment_instructions).map(g => <p key={g.seller_tenant_id} className="afm-hint">{g.seller_name}: {g.payment_instructions}</p>)}
        {(error || problems.length > 0) && <div role="alert" className="afm-err">{error || problems[0]}</div>}
        <div className="mkh-foot-acts">
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Keep shopping</button>
          <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy || !groups.length || problems.length > 0}>{busy ? "Placing…" : `Order · ${money(total, groups[0]?.currency)}`}</button>
        </div>
      </form>
    </Popup>
  )
}
