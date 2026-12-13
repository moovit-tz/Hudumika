import { redirect } from "next/navigation"
import { buildPageMetadata } from "@/lib/seo"

/** Roles are managed with the team (Hudumika ▸ People). */
export const metadata = buildPageMetadata({
  title: "Team Access & Roles",
  description: "Redirect to workspace team role and permission management.",
  index: false,
})

export default function TeamAccessPage() { redirect("/dashboard/team") }
