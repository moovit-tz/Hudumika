import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { AngaStockUnitDetail } from "./_detail-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — Stock Unit",
  description: "Aviation Parts — Stock Unit workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }

export const dynamic = "force-dynamic"

export default async function AngaStockUnitDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const { id } = await params
  const { certificates, traceChain: chain, ...unit } = await angaGet<AngaRow>(`/stock-units/${encodeURIComponent(id)}`).catch(or404)
  const [part, locations] = await Promise.all([angaGet<AngaRow>(`/parts/${encodeURIComponent(unit.partId)}`).catch(() => null), angaGet<AngaRow[]>("/locations")])
  const traceChain = [...(chain ?? [])].sort((a: { sequence: number }, b: { sequence: number }) => a.sequence - b.sequence)

  return (
    <AngaStockUnitDetail
      unit={unit}
      part={part ?? null}
      locations={locations}
      initialCertificates={certificates}
      initialTraceChain={traceChain}
      canManage={can(session.user.role, "manage:anga")}
      canQuality={can(session.user.role, "manage:anga-quality")}
    />
  )
}
