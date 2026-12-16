import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listImports } from "@/lib/data/catalog"
import { buildPageMetadata } from "@/lib/seo"
import { ImportsClient } from "./imports-client"

export const metadata = buildPageMetadata({
  title: "Catalogue imports",
  description: "Catalogue imports for part fitment, vehicle coverage, and catalogue imports in Gulax.",
  index: false,
})

export default async function CatalogueImportsPage() {
  const [session, imports] = await Promise.all([auth(), listImports()])
  return <ImportsClient imports={imports} canManage={!!session && can(session.user.role, "manage:jobcards")} />
}
