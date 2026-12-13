import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listImports } from "@/lib/data/catalog"
import { ImportWorkspace } from "./import-workspace"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Catalogue imports",
  description: "Catalogue imports for part fitment, vehicle coverage, and catalogue imports in Gulax.",
  index: false,
})

export default async function CatalogueImportsPage() {
  const session = await auth()
  const imports = await listImports()
  return (
    <>
      <Header title="Catalogue imports" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/catalogue" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Catalogue</Link>
          <h2 className="jc-page-title">Imports</h2>
          <p className="jc-page-sub">Preview first: nothing is written until you apply. A rerun of the same file changes only what changed, and an applied import can be undone.</p>
        </div></div></div>
        <ImportWorkspace initialImports={imports} canManage={!!session && can(session.user.role, "manage:jobcards")} />
      </main>
    </>
  )
}
