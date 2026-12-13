import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { computeAogSla } from "@/lib/anga/aog-sla"
import { AngaAogCases } from "./_aog-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Aviation Parts — AOG Cases",
  description: "Aviation Parts — AOG Cases workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function AngaAogPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const [cases, milestoneEvents, pauseEvents, customers, officers] = await Promise.all([
    angaGet<AngaRow[]>("/aog-cases"), angaGet<AngaRow[]>("/aog-milestone-events"), angaGet<AngaRow[]>("/aog-pause-events"),
    angaGet<AngaRow[]>("/customers"), angaGet<{ id: string; name: string | null }[]>("/officers"),
  ])

  const now = new Date()
  const casesWithSla = cases.map(c => {
    const pauses = pauseEvents.filter(p => p.caseId === c.id)
    const sla = c.targetResolutionAt
      ? computeAogSla({
          openedAt: c.openedAt,
          targetResolutionAt: c.targetResolutionAt,
          pauseEvents: pauses.map(p => ({ pausedAt: p.pausedAt, resumedAt: p.resumedAt })),
          now,
        })
      : null
    const isPaused = pauses.some(p => p.resumedAt === null)
    return { ...c, sla, isPaused }
  })

  const canManage = can(session.user.role, "manage:anga")

  return (
    <AngaAogCases
      initialCases={casesWithSla}
      milestoneEvents={milestoneEvents}
      pauseEvents={pauseEvents}
      customers={customers}
      officers={officers}
      canManage={canManage}
    />
  )
}
