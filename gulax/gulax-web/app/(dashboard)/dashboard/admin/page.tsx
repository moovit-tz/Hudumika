import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { Header } from "@/components/layout/header"
import { ManagedInHudumika, hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Platform admin",
  description: "Cross-tenant workspace and plan administration handoff to the Hudumika staff console.",
  index: false,
})

/**
 * The standalone app's cross-company "Super Admin" screen. Every workspace
 * is now a Hudumika tenant, and cross-tenant administration is Hudumika's
 * audited staff console, never a Gulax page.
 */
export default async function AdminPage() {
  const session = await auth()
  if (session?.user.role !== "super_admin") redirect("/dashboard")
  return (
    <>
      <Header title="Platform admin" />
      <main className="g-main">
        <ManagedInHudumika title="Platform administration moved" href={`${hudumikaWebUrl()}/console`} action="Open the Hudumika staff console">
          Workspaces, plans and cross-tenant support are handled in Hudumika&apos;s staff console, where every action is audited.
        </ManagedInHudumika>
      </main>
    </>
  )
}
