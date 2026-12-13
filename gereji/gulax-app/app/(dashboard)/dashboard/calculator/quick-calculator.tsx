"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { FileText, RotateCcw } from "lucide-react"
import { LineEditor, newLine, type DraftLine } from "../estimates/_line-editor"

export function QuickCalculator({ taxPct, taxCode }: { taxPct: number | null; taxCode: string | null }) {
  const router = useRouter()
  const [lines, setLines] = useState<DraftLine[]>([newLine("part"), newLine("labour")])
  const [error, setError] = useState("")
  const filled = lines.filter(l => l.description.trim())
  const unpriced = filled.filter(l => l.unit_price === "").length

  function toEstimate() {
    setError("")
    if (filled.length === 0) return setError("Add at least one line")
    try { sessionStorage.setItem("gereji-calc-lines", JSON.stringify(filled)) } catch { return setError("Your browser blocked the hand-off; build the estimate directly instead") }
    router.push("/dashboard/estimates/new?from=calculator")
  }

  return (
    <section className="g-card" aria-labelledby="qc-lines" style={{ minWidth: 0 }}>
      <div className="g-card-header"><h2 id="qc-lines">Work and parts</h2>
        <span className="g-td-muted">{taxPct != null ? `VAT ${taxPct}%${taxCode ? ` (${taxCode})` : ""}, the workspace default` : "No default sales tax is set in FinOps"}</span></div>
      <LineEditor lines={lines} onChange={setLines} taxPct={taxPct ?? 0} />
      {unpriced > 0 && <p className="g-td-sm" style={{ color: "var(--st-amber)" }}>{unpriced} line{unpriced > 1 ? "s have" : " has"} no price yet and {unpriced > 1 ? "are" : "is"} left out of the total.</p>}
      {error && <p role="alert" style={{ color: "var(--st-red)" }}>{error}</p>}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 14 }}>
        <button type="button" className="g-btn g-btn-primary" onClick={toEstimate}><FileText size={15} /> Turn into an estimate</button>
        <button type="button" className="g-btn g-btn-ghost" onClick={() => setLines([newLine("part"), newLine("labour")])}><RotateCcw size={15} /> Start again</button>
      </div>
    </section>
  )
}
