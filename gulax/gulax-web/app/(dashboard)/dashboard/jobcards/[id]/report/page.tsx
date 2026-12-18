import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { getJobCard } from "@/lib/data/job-cards"
import { getWorkspace } from "@/lib/data/workspace"
import { getCurrency } from "@/lib/get-currency"
import { parseInspection } from "@/lib/job-workflow"
import { JobReport, type ReportData } from "@/components/job-report"
import { PrintButton } from "@/components/print-button"
import { unitWords } from "@/lib/units"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Job report",
  description: "Printable job card report: each step, proof, notes and work done.",
  index: false,
})

function asChecklist(raw: string | null): Record<string, boolean> | null {
  try { const v = raw ? JSON.parse(raw) : null; return v && typeof v === "object" ? v : null } catch { return null }
}

/** The workshop's printable job report (Print → Save as PDF). Proof is served to signed-in staff. */
export default async function JobReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const [detail, ws, currency] = await Promise.all([getJobCard(id), getWorkspace().catch(() => null), getCurrency()])
  if (!detail) notFound()
  const { job, vehicle: v, customer: c, items, totals } = detail
  const data: ReportData = {
    reference: job.number, status: job.stage, priority: job.priority, openedAt: String(job.checkinAt),
    workshop: ws?.company?.name ?? "Workshop",
    vehicle: { registration: v?.plate ?? null, make: v?.make ?? null, model: v?.model ?? null, year: v?.year ?? null, label: unitWords(v?.industry ?? "cars").One, industry: v?.industry ?? "cars" },
    customerName: c?.name ?? null, complaint: job.description ?? null, diagnosis: job.diagnosis ?? null,
    mileageIn: job.mileageIn ?? null, mileageOut: job.mileageOut ?? null, fuelLevel: job.fuelLevel ?? null,
    checkin: asChecklist(job.checkinItems ?? null), scratchMap: job.scratchMap ?? null,
    workflow: parseInspection(job.inspection).wf, inspection: parseInspection(job.inspection).base,
    items: items.map(i => ({ id: i.id, type: i.type, description: i.description, quantity: i.quantity, unitPrice: i.unitPrice, total: i.total })),
    showPrices: true, currency: detail.invoice?.currency ?? currency, total: totals.labour + totals.parts,
  }
  return (
    <main className="g-main jrp-print-root" style={{ paddingBottom: 32 }}>
      <div className="jrp-toolbar">
        <Link href={`/dashboard/jobcards/${id}`} className="g-btn g-btn-outline g-btn-sm" style={{ marginRight: "auto" }}><ArrowLeft size={14} /> Back to the job card</Link>
        <PrintButton />
      </div>
      <JobReport data={data} fileUrl={f => `/api/jobcards/${id}/evidence/${f}`} />
    </main>
  )
}
