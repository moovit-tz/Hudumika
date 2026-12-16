"use client"

/** One marketplace order: what was bought, the paperwork behind it, and the next step for whoever is looking. */
import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Two } from "@/components/market/desk"
import { Popup } from "@/components/market/shelf"
import { Field, Select, Text } from "@/components/market/action-form"
import { day, money, num, openRefund, orderStage, paymentState, send, type JobCard, type Order, type Side } from "./_market"

type Paper = { kind: "bill" | "invoice"; number: string; status: string; total: number; paid: number; credited: number; due: number } | null
type Detail = { order: Order; paperwork: Paper; tracking: { status: string; location: string | null; tracked_at: string }[] }
type Step = "pay" | "receive" | "fit" | "return" | "cancel" | "check" | "send" | "refused" | "takeback" | "cash" | "refund" | "refundref" | "gotrefund"

const BEFORE = ["placed", "confirmed", "picking", "delivery_failed"]
const open = (i: Order["items"][number]) => num(i.quantity) - num(i.accepted_qty) - num(i.rejected_qty)

/** What each side can do now, most useful first. */
export function orderSteps(o: Order, side: Side, due = 0): { step: Step; label: string }[] {
  const pod = o.payment_method === "pay_on_delivery"
  const out: { step: Step; label: string }[] = []
  const add = (ok: boolean, step: Step, label: string) => { if (ok) out.push({ step, label }) }
  const before = BEFORE.includes(o.status)
  const refund = openRefund(o)
  if (side === "buyer") {
    add(refund?.status === "sent", "gotrefund", "Check refund")
    add(before && !pod && o.payment_status !== "verified", "pay", o.payment_reference && o.payment_status !== "rejected" ? "Change payment reference" : "Send payment reference")
    add(["dispatched", "partially_received"].includes(o.status), "receive", "Receive")
    add(!o.return_requested_at && ["received", "discrepancy", "partially_received"].includes(o.status) && o.items.some(i => num(i.accepted_qty) > num(i.issued_qty)), "fit", "Fit to a job")
    add(!o.return_requested_at && ["received", "discrepancy"].includes(o.status) && o.items.every(i => num(i.issued_qty) === 0), "return", "Return")
  } else {
    add(before && !pod && o.payment_status === "unverified" && !!o.payment_reference, "check", "Check payment")
    add(before && (pod || o.payment_status === "verified"), "send", o.delivery_mode === "collection" ? "Ready to collect" : "Send")
    add(!!o.return_requested_at && o.status !== "returned", "takeback", "Accept return")
    add(o.status === "discrepancy" && !o.return_requested_at, "refused", "Credit refused items")
    add(pod && due > 0 && ["dispatched", "partially_received", "received", "discrepancy"].includes(o.status) && !o.return_requested_at, "cash", "Record payment")
    add(num(o.refund_due) > 0, "refund", "Record refund")
    add(refund?.status === "not_found", "refundref", "Fix reference")
  }
  // Once it is paid, only the seller can cancel: the money goes back to the buyer.
  add(before && (side === "seller" || o.payment_status !== "verified"), "cancel", "Cancel order")
  return out
}

const ASK: Record<Step, { title: string; button: string; text?: string }> = {
  pay: { title: "Payment reference", button: "Send reference", text: "The seller checks it against their bank or mobile money before sending the goods." },
  receive: { title: "Count in the delivery", button: "Receive", text: "Accepted items go into your stock, and the supplier bill is written for you." },
  fit: { title: "Fit to a job card", button: "Fit parts" },
  return: { title: "Return this order", button: "Ask to return", text: "When the seller accepts, your stock and your supplier bill go down." },
  cancel: { title: "Cancel this order", button: "Cancel order" },
  check: { title: "Check the payment", button: "Payment received" },
  send: { title: "Send this order", button: "Send", text: "The items leave your stock now." },
  refused: { title: "Credit refused items", button: "Credit them", text: "Do this when you have the refused items back. They return to your stock and a credit note is written." },
  takeback: { title: "Accept the return", button: "Accept return", text: "Do this when you have the goods back. They return to your stock and a credit note is written." },
  cash: { title: "Record payment", button: "Record payment", text: "The buyer's bill is marked paid too." },
  refund: { title: "Record the refund", button: "Refund sent", text: "Send the money yourself first. This records it and tells the buyer." },
  refundref: { title: "Fix the refund reference", button: "Send reference", text: "The buyer could not find the refund. Check the reference and send it again." },
  gotrefund: { title: "Check the refund", button: "Refund received" },
}
const PAID_WITH: [string, string][] = [["mpesa", "M-Pesa"], ["tigopesa", "Tigo Pesa"], ["airtel", "Airtel Money"], ["halotel", "Halotel"], ["bank", "Bank transfer"], ["cash", "Cash"]]

export function OrderPopup({ id, side, start, jobs, onClose, onDone }: { id: string; side: Side; start?: Step; jobs: JobCard[]; onClose: () => void; onDone: (message: string) => void }) {
  const [d, setD] = useState<Detail | null>(null)
  const [step, setStep] = useState<Step | null>(start ?? null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [method, setMethod] = useState("")
  // One key per popup, so a double click or a retry records the refund once.
  const [refundKey] = useState(() => crypto.randomUUID())
  const [counts, setCounts] = useState<Record<string, { accepted: string; rejected: string }>>({})

  const load = useCallback(() => send<Detail>("GET", `/api/marketplace/orders/${id}`).then(r => {
    setD(r)
    setCounts(Object.fromEntries(r.order.items.map(i => [i.id, { accepted: String(open(i)), rejected: "0" }])))
  }).catch(e => setError((e as Error).message)), [id])
  useEffect(() => { void load() }, [load])

  if (!d) return <Popup title="Order" onClose={onClose}>{error ? <div role="alert" className="afm-err">{error}</div> : <p className="afm-hint">Loading…</p>}</Popup>
  const { order: o, paperwork: p } = d
  const m = (n: unknown) => money(n, o.currency)
  const steps = orderSteps(o, side, p?.due ?? 0)
  const stage = orderStage(o)
  const refund = openRefund(o)
  // Suggest the way the buyer paid.
  const refundBy = method || (PAID_WITH.some(([k]) => k === o.payment_method) ? o.payment_method : "mpesa")
  const refusing = Object.values(counts).some(c => num(c.rejected) > 0)

  async function run(f: FormData, what: Step) {
    const at = `/api/marketplace/orders/${o.id}`
    const s = (k: string) => String(f.get(k) ?? "").trim()
    if (what === "pay") { await send("POST", `${at}/payment-reference`, { payment_reference: s("reference") }); return "Payment reference sent" }
    if (what === "receive") {
      const r = await send<{ order: Order }>("POST", `${at}/receive`, { request_key: crypto.randomUUID(), note: s("note") || undefined,
        lines: o.items.map(i => ({ item_id: i.id, accepted: num(counts[i.id]?.accepted), rejected: num(counts[i.id]?.rejected) })).filter(l => l.accepted + l.rejected > 0) })
      return `Received into stock. Supplier bill ${r.order.buyer_bill_number} is ready`
    }
    if (what === "fit") { await send("POST", `${at}/issue-to-job`, { job_card_id: o.buyer_job_card_id ?? s("job") }); return "Parts added to the job card" }
    if (what === "return") { await send("POST", `${at}/return`, { reason: s("reason") }); return "Return asked for" }
    if (what === "cancel") { await send("POST", `${at}/cancel`, { reason: s("reason") }); return "Order cancelled" }
    if (what === "send") { const r = await send<{ order: Order }>("POST", `${at}/dispatch`, {}); return r.order.tuma_tracking_code ? `Sent with Tuma, parcel ${r.order.tuma_tracking_code}` : "Order sent" }
    if (what === "refused" || what === "takeback") {
      const r = await send<{ order: Order; refund_due: number }>("POST", `${at}/${what === "refused" ? "accept-refused" : "accept-return"}`, {})
      const note = what === "refused" ? r.order.refused_credit_note_number ?? r.order.return_credit_note_number : r.order.return_credit_note_number
      return `${note ? `Credit note ${note} written` : "Done"}${r.refund_due > 0 ? `. Refund ${m(r.refund_due)} to the buyer` : ""}`
    }
    if (what === "refund") { await send("POST", `${at}/refund`, { method: refundBy, reference: s("reference") || undefined, request_key: refundKey }); return "Refund recorded. The buyer has been told" }
    if (what === "refundref") { await send("POST", `${at}/refunds/${refund?.id}/reference`, { reference: s("reference") }); return "New reference sent" }
    if (what === "gotrefund") { await send("POST", `${at}/refunds/${refund?.id}/confirm`, { received: true }); return "Refund received" }
    await send("POST", `/api/ec/orders/${o.seller_order_id}/verify-payment`, { action: "verify", record_payment_amount: p?.due || num(o.total_amount), request_key: `pay-${o.id}` })
    return "Payment recorded"
  }
  async function act(what: Step, f: FormData, other?: () => Promise<string>) {
    setBusy(true); setError("")
    try { const message = other ? await other() : await run(f, what); onDone(`${o.order_number}: ${message}`) }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  if (step) {
    const ask = ASK[step]
    return (
      <Popup title={ask.title} onClose={onClose}>
        <form id="mkh-step" className="afm-step" onSubmit={e => { e.preventDefault(); void act(step, new FormData(e.currentTarget)) }}>
          {ask.text && <p className="afm-hint">{ask.text}</p>}
          {step === "cancel" && side === "seller" && o.payment_status === "verified" && <p className="afm-hint">This order is paid. A credit note is written, and you owe the buyer {m(o.total_amount)}.</p>}
          {step === "pay" && <Field label="Reference" name="reference" required minLength={2} maxLength={120} defaultValue={o.payment_reference ?? ""} placeholder="Bank or mobile money reference" />}
          {(step === "return" || step === "cancel") && <Text label="Reason" name="reason" required minLength={3} maxLength={500} rows={3} />}
          {step === "fit" && !o.buyer_job_card_id && (jobs.length
            ? <Select label="Job card" name="job" required options={jobs.map(j => [j.id, [j.job_number ?? j.id.slice(0, 8), j.vehicle_plate].filter(Boolean).join(" · ")])} />
            : <p className="afm-hint">There is no open job card.</p>)}
          {step === "refund" && (
            <>
              <Rows rows={[["Amount", m(o.refund_due)], ["To", o.buyer_tenant_name]]} />
              <div className="afm-grid">
                <Select label="Paid with" name="method" options={PAID_WITH} value={refundBy} onChange={e => setMethod(e.target.value)} />
                <Field label={refundBy === "cash" ? "Reference (optional)" : "Reference"} name="reference" required={refundBy !== "cash"} maxLength={120} />
              </div>
            </>
          )}
          {step === "refundref" && refund && (
            <>
              <Rows rows={[["Amount", m(refund.amount)], ["To", o.buyer_tenant_name], ...(refund.buyer_note ? [["Buyer's note", refund.buyer_note] as [string, ReactNode]] : [])]} />
              <Field label="Reference" name="reference" required maxLength={120} defaultValue={refund.reference ?? ""} />
            </>
          )}
          {step === "gotrefund" && refund && (
            <>
              <Rows rows={[["Amount", m(refund.amount)], ["Paid with", PAID_WITH.find(([k]) => k === refund.method)?.[1] ?? refund.method], ["Reference", refund.reference ?? "None"], ["From", o.seller_tenant_name]]} />
              <Field label="Note to the seller if it is missing" id="mkh-missing" maxLength={500} />
            </>
          )}
          {step === "check" && <Rows rows={[["Amount", m(p?.due || o.total_amount)], ["Reference", o.payment_reference ?? "None"], ["From", o.buyer_tenant_name]]} />}
          {step === "cash" && <Rows rows={[["Amount", m(p?.due)], ["From", o.buyer_tenant_name]]} />}
          {step === "receive" && (
            <>
              <div className="mkh-count is-head"><span>Item</span><span>Accept</span><span>Refuse</span></div>
              {o.items.filter(i => open(i) > 0).map(i => (
                <div key={i.id} className="mkh-count">
                  <Two a={i.title} b={`${open(i)} to come`} />
                  {(["accepted", "rejected"] as const).map(k => (
                    <input key={k} className="g-input" type="number" min={0} max={open(i)} step="any" aria-label={`${k === "accepted" ? "Accept" : "Refuse"} ${i.title}`} value={counts[i.id]?.[k] ?? "0"}
                      onChange={e => {
                        // Accepted and refused always share what is still to come.
                        const v = e.target.value, rest = String(Math.max(0, open(i) - num(v)))
                        setCounts(c => ({ ...c, [i.id]: { ...c[i.id], [k]: v, ...(k === "rejected" ? { accepted: rest } : num(v) + num(c[i.id]?.rejected) > open(i) ? { rejected: rest } : {}) } }))
                      }} />
                  ))}
                </div>
              ))}
              {refusing && <Field label="What was wrong?" name="note" required maxLength={500} placeholder="Wrong size, broken box" />}
            </>
          )}
          {error && <div role="alert" className="afm-err">{error}</div>}
          <div className="mkh-foot-acts">
            <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setStep(null); setError("") }}>Back</button>
            {step === "check" && <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => act("check", new FormData(), async () => {
              await send("POST", `/api/ec/orders/${o.seller_order_id}/verify-payment`, { action: "reject", reason: "Payment not found" }); return "Payment not found. The buyer can send another reference" })}>Not received</button>}
            {step === "gotrefund" && <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => act("gotrefund", new FormData(), async () => {
              const note = (document.getElementById("mkh-missing") as HTMLInputElement | null)?.value.trim()
              await send("POST", `/api/marketplace/orders/${o.id}/refunds/${refund?.id}/confirm`, { received: false, note: note || undefined }); return "The seller has been asked to check the refund" })}>Not received</button>}
            <button type="submit" className={`g-btn ${step === "cancel" ? "g-btn-danger" : "g-btn-primary"} g-btn-sm`} disabled={busy || (step === "fit" && !o.buyer_job_card_id && !jobs.length)}>{busy ? "Saving…" : ask.button}</button>
          </div>
        </form>
      </Popup>
    )
  }

  const bill: [string, ReactNode][] = p ? [
    [p.kind === "bill" ? "Supplier bill" : "Invoice", p.number],
    ["Paid", m(p.paid)], ...(p.credited > 0 ? [["Credited", m(p.credited)] as [string, ReactNode]] : []), ["Still to pay", m(p.due)],
  ] : [["Supplier bill", ["received", "returned", "cancelled"].includes(o.status) ? "None for this order" : "Written when the goods arrive"], ["Payment", paymentState(o, side)]]
  return (
    <Popup title={o.order_number} wide onClose={onClose} foot={(
      <>
        <span style={{ flex: 1 }} />
        {steps.slice().reverse().map((s, i) => <button key={s.step} type="button" className={`g-btn ${i === steps.length - 1 && s.step !== "cancel" ? "g-btn-primary" : "g-btn-outline"} g-btn-sm`} onClick={() => setStep(s.step)}>{s.label}</button>)}
      </>
    )}>
      <div className="mkh-who"><Two a={side === "buyer" ? o.seller_tenant_name : o.buyer_tenant_name} b={`${day(o.created_at)} · ${MODE[o.delivery_mode]}${o.tuma_tracking_code ? ` · ${o.tuma_tracking_code}` : ""}`} /><span className={`mkh-pill${stage.hot ? " is-brand" : ""}`}>{stage.label}</span></div>
      <div className="mkh-lines">
        {o.items.map(i => (
          <div key={i.id}><Two a={i.title} b={[`${num(i.quantity)} × ${m(i.unit_price)}`, num(i.accepted_qty) ? `${num(i.accepted_qty)} accepted` : "", num(i.rejected_qty) ? `${num(i.rejected_qty)} refused` : "", num(i.issued_qty) ? `${num(i.issued_qty)} fitted` : ""].filter(Boolean).join(" · ")} />
            <b>{m(num(i.quantity) * num(i.unit_price))}</b></div>
        ))}
        {num(o.delivery_fee) > 0 && <div><span>Delivery</span><b>{m(o.delivery_fee)}</b></div>}
        {num(o.tax_amount) > 0 && <div><span>Tax</span><b>{m(o.tax_amount)}</b></div>}
        <div className="is-total"><span>Total</span><b>{m(o.total_amount)}</b></div>
      </div>
      <Rows rows={[
        ...bill,
        ...(side === "buyer" && o.seller_invoice_number ? [["Seller's invoice", o.seller_invoice_number] as [string, ReactNode]] : []),
        ...[o.refused_credit_note_number, o.return_credit_note_number].filter(Boolean).map(n => ["Credit note", n] as [string, ReactNode]),
        ...(num(o.refund_due) > 0 ? [[side === "buyer" ? "Refund coming to you" : "Refund to pay", m(o.refund_due)] as [string, ReactNode]] : []),
        ...o.refunds.map(r => [r.status === "received" ? "Refunded" : r.status === "sent" ? "Refund sent" : "Refund not found", `${m(r.amount)}${r.reference ? `, ${r.reference}` : ""}`] as [string, ReactNode]),
        ...(o.payment_note ? [["Seller's note", o.payment_note] as [string, ReactNode]] : []),
        ...(o.discrepancy_notes ? [["Refused because", o.discrepancy_notes] as [string, ReactNode]] : []),
        ...(o.return_reason ? [["Return reason", o.return_reason] as [string, ReactNode]] : []),
        ...(o.cancel_reason ? [["Cancelled because", o.cancel_reason] as [string, ReactNode]] : []),
        ...(d.tracking.length ? [["Parcel", `${d.tracking[d.tracking.length - 1].status.toLowerCase().replace(/_/g, " ")}, ${day(d.tracking[d.tracking.length - 1].tracked_at)}`] as [string, ReactNode]] : []),
      ]} />
    </Popup>
  )
}

const MODE = { collection: "Collection", tuma_parcel: "Tuma parcel", seller_delivery: "Seller delivers" } as const
const Rows = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="isx-kv">{rows.map(([k, v], i) => <div key={`${k}${i}`}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>
