import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { Header } from "@/components/layout/header"
import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { buildPageMetadata } from "@/lib/seo"
import { PlatformClient } from "./platform-client"

export const metadata = buildPageMetadata({
  title: "Platform",
  description: "Gulax totals, workspaces and licence checks for platform staff.",
  index: false,
})

/** Platform staff only. Signing in as a customer, plans and billing stay in Hudumika's audited console. */
export default async function AdminPage() {
  const session = await auth()
  if (session?.user.role !== "super_admin") redirect("/dashboard")
  return (
    <>
      <Header title="Platform" />
      <main className="g-main isx-main"><PlatformClient consoleUrl={`${hudumikaWebUrl()}/console`} /></main>
    </>
  )
}
