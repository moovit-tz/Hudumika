import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { HudumikaError } from "@/lib/hudumika/client"
import { getVisit, getSpaces } from "@/lib/data/yard"
import { VisitWorkspace } from "./visit-workspace"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Visit",
  description: "Visit management for Gulax Yard zones, parking slots, and hourly wash bays.",
  index: false,
})

export default async function VisitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const detail = await getVisit(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e })
  const spaces = await getSpaces(detail.visit.branch_id)
  const session = await auth()
  return (
    <>
      <Header title={`Visit ${detail.visit.visit_number}`} />
      <main className="g-main" style={{ maxWidth: "none" }}>
        <VisitWorkspace detail={detail} spaces={spaces} isManager={!!session && can(session.user.role, "manage:settings")} />
      </main>
    </>
  )
}
