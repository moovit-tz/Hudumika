"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { NumberInput } from "@/components/ui/number-input"

type Claim = { id: string; status: string; approvedAmount: number | null }

const NEXT_STATUS: Record<string, string> = {
  lodged: "inspecting", inspecting: "approved", approved: "settled",
}
const NEXT_LABEL: Record<string, string> = {
  lodged: "Mark as Inspecting", inspecting: "Approve Claim", approved: "Mark Settled",
}

export function ClaimActions({ claim }: { claim: Claim }) {
  const router = useRouter()
  const [loading,    setLoading]    = useState(false)
  const [approvedAmt, setApprovedAmt] = useState(claim.approvedAmount ? String(claim.approvedAmount) : "")
  const [notes,      setNotes]      = useState("")
  const [adjName,    setAdjName]    = useState("")

  const nextStatus = NEXT_STATUS[claim.status]

  async function advance() {
    if (!nextStatus) return
    setLoading(true)
    const body: Record<string, unknown> = { status: nextStatus }
    if (nextStatus === "approved" && approvedAmt)  body.approvedAmount = Number(approvedAmt)
    if (nextStatus === "inspecting" && adjName)    body.adjustorName   = adjName
    if (nextStatus === "settled")                  body.settledAt      = new Date().toISOString()
    if (nextStatus === "inspecting")               body.inspectedAt    = new Date().toISOString()
    if (notes) body.notes = notes
    await fetch(`/api/insurance/claims/${claim.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    router.refresh()
    setLoading(false)
  }

  async function reject() {
    setLoading(true)
    await fetch(`/api/insurance/claims/${claim.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "rejected", notes }),
    })
    router.refresh()
    setLoading(false)
  }

  if (claim.status === "settled" || claim.status === "rejected") {
    return (
      <div className="g-card">
        <div className="ins-card-hdr"><span className="ins-card-title">Actions</span></div>
        <div className={`ins-empty ${claim.status === "settled" ? "ins-empty-settled" : "ins-empty-rejected"}`}>
          Claim is {claim.status}.
        </div>
      </div>
    )
  }

  return (
    <div className="g-card">
      <div className="ins-card-hdr"><span className="ins-card-title">Update Claim</span></div>
      <div className="ins-actions-form">
        {claim.status === "inspecting" && (
          <div className="njc-field">
            <label className="njc-label" htmlFor="ca-approved">Approved Amount (TZS)</label>
            <NumberInput id="ca-approved" className="g-input" value={approvedAmt}
              onChange={e => setApprovedAmt(e.target.value)} placeholder="Enter approved amount" />
          </div>
        )}
        {claim.status === "lodged" && (
          <div className="njc-field">
            <label className="njc-label" htmlFor="ca-adj">Loss Adjustor</label>
            <input id="ca-adj" className="g-input" value={adjName}
              onChange={e => setAdjName(e.target.value)} placeholder="Adjustor name" />
          </div>
        )}
        <div className="njc-field">
          <label className="njc-label" htmlFor="ca-notes">Notes</label>
          <textarea id="ca-notes" className="g-textarea" rows={2} value={notes}
            onChange={e => setNotes(e.target.value)} placeholder="Update notes…" />
        </div>
        {nextStatus && (
          <button type="button" className="g-btn g-btn-primary" onClick={advance} disabled={loading}>
            {loading ? "Updating…" : NEXT_LABEL[claim.status]}
          </button>
        )}
        {(claim.status === "lodged" || claim.status === "inspecting") && (
          <button type="button" className="g-btn g-btn-outline ins-reject-btn" onClick={reject} disabled={loading}>
            Reject Claim
          </button>
        )}
      </div>
    </div>
  )
}
