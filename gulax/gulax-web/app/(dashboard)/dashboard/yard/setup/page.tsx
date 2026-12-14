import { redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listBranches } from "@/lib/data/branches"
import { getSpaces, getTariffs, getWashServices } from "@/lib/data/yard"
import { YardSetup } from "./yard-setup"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Yard setup",
  description: "Yard setup management for Gulax Yard zones, parking slots, and hourly wash bays.",
  index: false,
})

export default async function YardSetupPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const session = await auth()
  if (!session || !can(session.user.role, "manage:settings")) redirect("/dashboard/yard")
  const { branch } = await searchParams
  const branches = await listBranches()
  const current = branches.find(b => b.id === branch) ?? branches[0]
  if (!current) redirect("/dashboard/settings/locations")
  const [spaces, tariffs, services] = await Promise.all([getSpaces(current.id), getTariffs(current.id), getWashServices(current.id)])
  return (
    <>
      <Header title="Yard setup" />
      <main className="g-main ysu-main">
        <YardSetup branchId={current.id} branchName={current.name} spaces={spaces} tariffs={tariffs} services={services} />
      </main>
    </>
  )
}
