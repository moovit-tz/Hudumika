import { redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listBranches } from "@/lib/data/branches"
import { addonsOn } from "@/components/yard-addon/addon-gate"
import { getSpaces, getTariffs, getWashServices } from "@/lib/data/yard"
import { YardSetup } from "./yard-setup"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Yard setup",
  description: "Bays, parking tariff, wash lanes and wash services for a branch.",
  index: false,
})

export default async function YardSetupPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const session = await auth()
  if (!session || !can(session.user.role, "manage:settings")) redirect("/dashboard/yard")
  const { branch } = await searchParams
  const on = await addonsOn()
  if (!on.yard && !on.wash) return null // the layout offers to turn them on
  const branches = await listBranches()
  const current = branches.find(b => b.id === branch) ?? branches[0]
  if (!current) redirect("/dashboard/settings/locations")
  const [spaces, tariffs, services] = await Promise.all([getSpaces(current.id), on.yard ? getTariffs(current.id) : [], on.wash ? getWashServices(current.id) : []])
  return (
    <>
      <Header title={on.yard ? "Yard setup" : "Wash setup"} />
      <main className="g-main ysu-main">
        <YardSetup branchId={current.id} branchName={current.name} spaces={spaces} tariffs={tariffs} services={services} />
      </main>
    </>
  )
}
