import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { HudumikaError } from "@/lib/hudumika/client"
import { getDiagram } from "@/lib/data/diagrams"
import { DiagramViewer } from "./viewer"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Parts diagram",
  description: "Parts diagram workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function DiagramPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ model?: string }> }) {
  const { id } = await params
  const { model } = await searchParams
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const modelId = model && /^[0-9a-f-]{36}$/i.test(model) ? model : undefined
  const d = await getDiagram(id, modelId).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e })
  const session = await auth()
  const canEdit = !!session && can(session.user.role, "manage:jobcards") && session.user.role !== "receptionist"
  return (
    <>
      <Header title={d.diagram.title} />
      <main className="g-main" style={{ maxWidth: "none" }}>
        <DiagramViewer detail={d} canEdit={canEdit} />
      </main>
    </>
  )
}
