"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import Link from "next/link"
import { Send, CheckCircle2, XCircle, GitBranch, Wrench, Pencil, Save, Clock } from "lucide-react"
import { useCurrency } from "@/lib/currency-context"
import type { Estimate } from "@/lib/data/estimates"
import { LineEditor, toLineInput, type DraftLine } from "../_line-editor"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"

export const ESTIMATE_BADGE: Record<string, { label: string; cls: string }> = {
  draft: { label: "Draft", cls: "g-badge-gray" }, sent: { label: "Sent", cls: "g-badge-blue" },
  approved: { label: "Approved", cls: "g-badge-green" }, partially_approved: { label: "Partly approved", cls: "g-badge-yellow" },
  rejected: { label: "Declined", cls: "g-badge-red" }, expired: { label: "Expired", cls: "g-badge-gray" },
  converted: { label: "Job opened", cls: "g-badge-purple" }, superseded: { label: "Superseded", cls: "g-badge-gray" },
}
const CHANNELS = [["in_person", "In person"], ["phone", "Phone"], ["whatsapp", "WhatsApp"], ["email", "Email"], ["portal", "Customer portal"], ["fleet_requisition", "Fleet requisition"]] as const

export function EstimateClient({ estimate: initial, canManage }: { estimate: Estimate; canManage: boolean }) {
  const router = useRouter()
  const { format } = useCurrency()
  const [e, setE] = useState(initial)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState("")
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<DraftLine[]>([])
  const [decisions, setDecisions] = useState<Record<string, "approved" | "declined">>(() => Object.fromEntries((initial.lines ?? []).map(l => [l.id, "approved"])))
  const [approver, setApprover] = useState(initial.customer_name ?? "")
  const [channel, setChannel] = useState<string>("in_person")
  const [note, setNote] = useState("")

  async function act(action: string, body?: unknown) {
    setBusy(action); setError("")
    const res = await fetch(`/api/estimates/${e.id}/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
    setBusy(null)
    const data = await res.json().catch(() => ({}))
    if (!res.ok) { setError(data.error ?? "That didn't work"); return null }
    return data
  }

  async function saveEdit() {
    const filled = draft.filter(l => l.description.trim())
    if (filled.some(l => l.unit_price === "")) { setError("Every line needs a price"); return }
    setBusy("save"); setError("")
    const res = await fetch(`/api/estimates/${e.id}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ lines: filled.map(toLineInput) }) })
    setBusy(null)
    const data = await res.json().catch(() => ({}))
    if (!res.ok) return setError(data.error ?? "Couldn't save")
    setE({ ...e, ...data }); setEditing(false)
  }

  const lines = e.lines ?? []
  const badge = ESTIMATE_BADGE[e.status] ?? { label: e.status, cls: "g-badge-gray" }
  const live = e.status !== "superseded"

  return (
    <>
      {error && <div className="g-alert" role="alert" style={{ background: "var(--st-red-bg)", color: "var(--st-red)", marginBottom: 16 }}>{error}</div>}

      <div className="est-grid">
        <section className="g-card" aria-labelledby="est-lines-h" style={{ minWidth: 0 }}>
          <div className="g-card-header">
            <h2 id="est-lines-h">Work and parts</h2>
            {e.status === "draft" && canManage && !editing && (
              <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => {
                setDraft(lines.map(l => ({ key: l.id, line_type: l.line_type, description: l.description, quantity: l.quantity, unit_price: l.unit_price, product_id: l.product_id ?? undefined, part_number: l.part_number ?? undefined, catalogue_price: l.catalogue_price })))
                setEditing(true)
              }}><Pencil size={15} /> Edit lines</button>
            )}
          </div>

          {editing ? (
            <>
              <LineEditor lines={draft} onChange={setDraft} taxPct={e.tax_pct} />
              <div style={{ display: "flex", gap: 10, marginTop: 16 }}>
                <button type="button" className="g-btn g-btn-primary" onClick={saveEdit} disabled={busy === "save"}><Save size={15} /> Save lines</button>
                <button type="button" className="g-btn g-btn-ghost" onClick={() => setEditing(false)}>Cancel</button>
              </div>
            </>
          ) : (
            <div className="g-table-wrap" style={{ padding: 0 }}>
              <table className="g-table">
                <thead><tr><th>Line</th><th>Qty</th><th>Unit price</th><th>Total</th><th>Customer</th></tr></thead>
                <tbody>
                  {lines.map(l => (
                    <tr key={l.id}>
                      <td>
                        <div style={{ fontWeight: 700 }}>{l.description}</div>
                        <div className="g-td-sm">
                          {l.line_type === "labour" ? "Labour" : l.line_type === "part" ? `Part${l.part_number ? ` · ${l.part_number}` : ""}` : l.line_type === "sublet" ? "Sublet" : "Other"}
                          {l.catalogue_price != null && l.catalogue_price !== l.unit_price && <> · catalogue {format(l.catalogue_price)} when quoted</>}
                        </div>
                      </td>
                      <td>{l.quantity}</td>
                      <td>{format(l.unit_price)}</td>
                      <td style={{ fontWeight: 700 }}>{format(l.total)}</td>
                      <td>
                        {e.status === "sent" && canManage ? (
                          <div style={{ display: "flex", gap: 6 }} role="group" aria-label={`Customer's answer for ${l.description}`}>
                            <button type="button" className={`njc-mode-tab${decisions[l.id] === "approved" ? " active" : ""}`} aria-pressed={decisions[l.id] === "approved"} onClick={() => setDecisions(d => ({ ...d, [l.id]: "approved" }))}>Yes</button>
                            <button type="button" className={`njc-mode-tab${decisions[l.id] === "declined" ? " active" : ""}`} aria-pressed={decisions[l.id] === "declined"} onClick={() => setDecisions(d => ({ ...d, [l.id]: "declined" }))}>No</button>
                          </div>
                        ) : l.decision === "approved" ? <span className="g-badge g-badge-green">Approved</span>
                          : l.decision === "declined" ? <span className="g-badge g-badge-red">Declined</span>
                          : <span className="g-badge g-badge-gray">Awaiting</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ display: "grid", gap: 6, justifyContent: "end", marginTop: 14, fontVariantNumeric: "tabular-nums" }}>
            <div style={{ display: "flex", gap: 24, justifyContent: "space-between" }}><span className="g-td-muted">Labour</span><strong>{format(e.labour_total)}</strong></div>
            <div style={{ display: "flex", gap: 24, justifyContent: "space-between" }}><span className="g-td-muted">Parts & other</span><strong>{format(e.parts_total)}</strong></div>
            <div style={{ display: "flex", gap: 24, justifyContent: "space-between" }}><span className="g-td-muted">VAT{e.tax_pct != null ? ` (${e.tax_pct}%)` : ""}</span><strong>{format(e.tax_total)}</strong></div>
            <div style={{ display: "flex", gap: 24, justifyContent: "space-between", fontSize: 18 }}><span>Estimate total</span><strong>{format(e.grand_total)}</strong></div>
            {e.approved_amount != null && <div style={{ display: "flex", gap: 24, justifyContent: "space-between", fontSize: 18, color: "var(--st-green)" }}><span>Approved amount</span><strong>{format(e.approved_amount)}</strong></div>}
          </div>
        </section>

        <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
          <section className="g-card" aria-labelledby="est-next">
            <div className="g-card-header"><h2 id="est-next">Next step</h2><span className={`g-badge ${badge.cls}`}>{badge.label}</span></div>

            {!live && <p className="g-td-muted">A newer revision replaced this one. It is kept as the record of what was offered.</p>}

            {e.status === "draft" && canManage && !editing && (
              <button type="button" className="g-btn g-btn-primary" style={{ width: "100%" }} disabled={!!busy}
                onClick={async () => { const d = await act("send"); if (d) setE({ ...e, ...d }) }}><Send size={15} /> Mark as sent to customer</button>
            )}
            {e.status === "draft" && canManage && !editing && !e.supersedes_id && (
              <div style={{ marginTop: 8 }}>
                <DeleteRecordButton endpoint={`/api/estimates/${e.id}`} doneHref="/dashboard/estimates" label="Delete draft" confirmText="Delete this draft estimate?" />
              </div>
            )}

            {e.status === "sent" && canManage && (
              <div style={{ display: "grid", gap: 12 }}>
                <p className="g-td-muted" style={{ margin: 0 }}>Record the customer&apos;s answer. Lines marked No stay on the estimate but won&apos;t be done or billed.</p>
                <div>
                  <label className="g-label" htmlFor="appr-name">Approved by</label>
                  <input id="appr-name" className="g-input" value={approver} onChange={ev => setApprover(ev.target.value)} placeholder="Customer or fleet officer's name" />
                </div>
                <div>
                  <label className="g-label" htmlFor="appr-ch">How</label>
                  <select id="appr-ch" className="g-select" value={channel} onChange={ev => setChannel(ev.target.value)}>
                    {CHANNELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                  </select>
                </div>
                <div>
                  <label className="g-label" htmlFor="appr-note">Note (optional)</label>
                  <input id="appr-note" className="g-input" value={note} onChange={ev => setNote(ev.target.value)} placeholder="e.g. Approved by phone at 10:40" />
                </div>
                <button type="button" className="g-btn g-btn-primary" disabled={!!busy || !approver.trim()}
                  onClick={async () => {
                    const d = await act("decision", { lines: lines.map(l => ({ id: l.id, decision: decisions[l.id] ?? "declined" })), approved_by_name: approver.trim(), approval_channel: channel, note: note.trim() || undefined })
                    if (d) setE(d)
                  }}><CheckCircle2 size={15} /> Save customer&apos;s answer</button>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  <button type="button" className="g-btn g-btn-outline" disabled={!!busy} onClick={async () => { const d = await act("revise"); if (d) router.push(`/dashboard/estimates/${d.id}`) }}><GitBranch size={15} /> Revise</button>
                  <button type="button" className="g-btn g-btn-ghost" disabled={!!busy} onClick={async () => { const d = await act("expire"); if (d) setE({ ...e, ...d }) }}><Clock size={15} /> Expired</button>
                </div>
              </div>
            )}

            {(e.status === "approved" || e.status === "partially_approved") && canManage && (
              <div style={{ display: "grid", gap: 10 }}>
                <p className="g-td-muted" style={{ margin: 0 }}>
                  {e.kind === "supplementary" ? "Add the approved lines to the open job card at the agreed prices." : "Open a job card with the approved lines at the agreed prices."}
                </p>
                <button type="button" className="g-btn g-btn-primary" disabled={!!busy}
                  onClick={async () => { const d = await act("convert"); if (d?.job_card?.id) router.push(`/dashboard/jobcards/${d.job_card.id}`) }}>
                  <Wrench size={15} /> {e.kind === "supplementary" ? "Add to job card" : "Open job card"}
                </button>
                <button type="button" className="g-btn g-btn-outline" disabled={!!busy} onClick={async () => { const d = await act("revise"); if (d) router.push(`/dashboard/estimates/${d.id}`) }}><GitBranch size={15} /> Revise</button>
              </div>
            )}

            {(e.status === "rejected" || e.status === "expired") && canManage && (
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <button type="button" className="g-btn g-btn-primary" disabled={!!busy} onClick={async () => { const d = await act("revise"); if (d) router.push(`/dashboard/estimates/${d.id}`) }}><GitBranch size={15} /> Revise and resend</button>
              </div>
            )}

            {e.status === "converted" && e.job_card_id && (
              <Link href={`/dashboard/jobcards/${e.job_card_id}`} className="g-btn g-btn-primary" style={{ width: "100%" }}><Wrench size={15} /> Open the job card</Link>
            )}
            {e.status === "rejected" && <p className="g-td-sm" style={{ marginTop: 10 }}><XCircle size={13} style={{ verticalAlign: "-2px" }} /> The customer declined every line.</p>}
          </section>

          {e.approved_by_name && (
            <section className="g-card" aria-labelledby="est-appr">
              <div className="g-card-header"><h2 id="est-appr">Approval record</h2></div>
              <div className="ins-detail-rows">
                <div className="ins-dr"><span className="ins-dr-k">Approved by</span><span className="ins-dr-v">{e.approved_by_name}</span></div>
                <div className="ins-dr"><span className="ins-dr-k">How</span><span className="ins-dr-v">{CHANNELS.find(c => c[0] === e.approval_channel)?.[1] ?? e.approval_channel}</span></div>
                {e.approved_at && <div className="ins-dr"><span className="ins-dr-k">When</span><span className="ins-dr-v">{new Date(e.approved_at).toLocaleString("en-GB")}</span></div>}
                <div className="ins-dr"><span className="ins-dr-k">Revision</span><span className="ins-dr-v">{e.revision}</span></div>
                {e.approval_note && <div className="ins-dr"><span className="ins-dr-k">Note</span><span className="ins-dr-v">{e.approval_note}</span></div>}
              </div>
            </section>
          )}

          {(e.revisions?.length ?? 0) > 1 && (
            <section className="g-card" aria-labelledby="est-revs">
              <div className="g-card-header"><h2 id="est-revs">Revisions</h2></div>
              <div className="ins-detail-rows">
                {e.revisions!.map(r => (
                  <Link key={r.id} href={`/dashboard/estimates/${r.id}`} className="ins-dr" aria-current={r.id === e.id ? "page" : undefined} style={{ textDecoration: "none", color: "inherit" }}>
                    <span className="ins-dr-k">Rev {r.revision} · {ESTIMATE_BADGE[r.status]?.label ?? r.status}</span>
                    <span className="ins-dr-v">{format(r.approved_amount ?? r.grand_total)}</span>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </aside>
      </div>
    </>
  )
}
