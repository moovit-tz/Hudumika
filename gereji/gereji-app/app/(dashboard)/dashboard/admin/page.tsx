import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { ManagedInHudumika, hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"

export const metadata = { title: "Platform admin" }

/**
 * The standalone app's cross-company "Super Admin" screen. Every workspace
 * is now a Hudumika tenant, and cross-tenant administration is Hudumika's
 * audited staff console, never a Gereji page.
 */
export default async function AdminPage() {
  const session = await auth()
  if (session?.user.role !== "super_admin") redirect("/dashboard")
  return (
    <main className="g-main">
      <ManagedInHudumika title="Platform administration moved" href={`${hudumikaWebUrl()}/console`} action="Open the Hudumika staff console">
        Workspaces, plans and cross-tenant support are handled in Hudumika&apos;s staff console, where every action is audited.
      </ManagedInHudumika>
    </main>
  )
}
