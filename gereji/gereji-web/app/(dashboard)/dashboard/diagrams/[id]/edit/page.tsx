import { notFound, redirect } from "next/navigation"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { HudumikaError } from "@/lib/hudumika/client"
import { getDiagram, diagramRevisions } from "@/lib/data/diagrams"
import { DiagramEditor, StartRevision } from "./editor"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit diagram",
  description: "Edit diagram workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function EditDiagramPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const session = await auth()
  if (!session || !can(session.user.role, "manage:jobcards") || session.user.role === "receptionist") redirect(`/dashboard/diagrams/${id}`)
  const [d, revs] = await Promise.all([
    getDiagram(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }),
    diagramRevisions(id),
  ])
  const draft = revs.revisions.find(r => r.status === "draft")
  return (
    <>
      <Header title={`Edit ${d.diagram.code}`} />
      <main className="g-main" style={{ maxWidth: "none" }}>
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href={`/dashboard/diagrams/${id}`} className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Back to viewer</Link>
          <h2 className="jc-page-title" style={{ fontSize: "clamp(20px, 2vw, 25px)" }}>{d.diagram.code} <span className="jc-page-title-accent">rev {d.diagram.revision}</span></h2>
          <p className="jc-page-sub">Revisions: {revs.revisions.map(r => `${r.revision} ${r.status}${r.uses ? ` (used ${r.uses}×)` : ""}`).join(" · ")}</p>
        </div></div></div>
        {d.diagram.status === "draft" ? <DiagramEditor detail={d} />
          : draft ? <p><Link className="g-btn g-btn-primary" href={`/dashboard/diagrams/${draft.id}/edit`}>Continue the draft (rev {draft.revision})</Link></p>
          : <StartRevision id={id} />}
      </main>
    </>
  )
}
