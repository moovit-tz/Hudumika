import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { getCurrency } from "@/lib/get-currency"
import { getOverview } from "@/lib/data/overview"
import { listUnits } from "@/lib/data/vehicles"
import { activeIndustry } from "@/lib/data/industry"
import { listJobCards } from "@/lib/data/job-cards"
import { listInvoices, OPEN_INVOICE_STATUSES } from "@/lib/data/invoices"
import { listParts } from "@/lib/data/parts"
import { GmsDashboard } from "./_gms-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Service board",
  description: "Service board workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function GmsPage() {
  const session = await auth()
  if (!session) redirect("/login")
  const [currency, industry] = await Promise.all([getCurrency(), activeIndustry()])

  const [overview, vehicles, jobCards, invoices, lowParts] = await Promise.all([
    getOverview(7, industry).catch(() => null),
    listUnits({ industry }).catch(() => []),
    listJobCards({ industry }).catch(() => []),
    listInvoices({ industry }).catch(() => []),
    listParts({ lowStock: true, limit: 20, industry }).catch(() => []),
  ])

  const openInvoices = invoices.filter((i) => OPEN_INVOICE_STATUSES.includes(i.status))
  const openReceivable = openInvoices.reduce((s, i) => s + i.balance, 0)
  const completedUnbilledJobs = jobCards.filter((j) => j.status === "completed" && !j.invoiceId)
  const activeWipValue = jobCards
    .filter((j) => j.stage !== "delivered" && j.stage !== "cancelled")
    .reduce((s, j) => s + j.total, 0)

  return (
    <GmsDashboard
      key={industry ?? "all"}
      currency={currency}
      role={session.user.role ?? "mechanic"}
      initialStats={overview?.stats ?? null}
      weeklyChart={overview?.chartData ?? []}
      vehicles={vehicles.map((v) => ({
        id: v.id,
        customerId: v.customerId,
        plate: v.plate,
        make: v.make,
        model: v.model,
        year: v.year,
        color: v.color,
        fuelType: v.fuelType,
        engineSize: v.engineSize,
        vin: v.vin,
        industry: v.industry,
        name: v.assetName,
        site: v.site,
        meterType: v.meterType,
        meter: v.meter,
        specs: v.specs,
        href: v.href,
        newJobHref: v.newJobHref,
        customerName: v.customerName,
        jobCount: v.jobCount,
        lastServiceSec: v.lastServiceSec,
        activeJobStatus: v.activeJobStatus,
      }))}
      jobCards={jobCards.slice(0, 60).map((j) => ({
        id: j.id,
        number: j.number,
        vehicleId: j.vehicleId,
        customerId: j.customerId,
        status: j.status,
        stage: j.stage,
        priority: j.priority,
        description: j.description,
        diagnosis: j.diagnosis,
        bayNumber: j.bayNumber,
        mechanicName: j.mechanicName,
        checkinAt: j.checkinAt,
        invoiceId: j.invoiceId,
        plate: j.plate,
        make: j.make,
        model: j.model,
        customerName: j.customerName,
        total: j.total,
        industry: j.industry,
      }))}
      abos={{
        openInvoicesCount: openInvoices.length,
        openReceivable,
        completedUnbilledCount: completedUnbilledJobs.length,
        activeWipValue,
        lowParts: lowParts.slice(0, 5).map((p) => ({
          id: p.id,
          name: p.name,
          quantity: p.quantity,
          minStock: p.minStock,
          unit: p.unit,
        })),
      }}
    />
  )
}
