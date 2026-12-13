import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { can, type Permission } from "@/lib/permissions"

/**
 * Call at the top of a server-component page to enforce role access.
 * Redirects to /dashboard if the user's role lacks the required permission.
 *
 * Usage:
 *   await requirePermission("view:billing")
 */
export async function requirePermission(permission: Permission) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, permission)) redirect("/dashboard")
}
