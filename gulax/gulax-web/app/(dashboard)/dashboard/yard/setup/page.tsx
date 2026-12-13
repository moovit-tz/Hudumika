import Link from "next/link"
import { redirect } from "next/navigation"
import { ArrowLeft } from "lucide-react"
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
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href={`/dashboard/yard?branch=${current.id}`} className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Yard</Link>
          <h2 className="jc-page-title">Yard setup · {current.name}</h2>
          <p className="jc-page-sub">Spaces, parking tariff and wash services for this branch. A tariff change applies from its start date; visits keep the tariff they arrived under.</p>
        </div></div></div>
        <YardSetup branchId={current.id} spaces={spaces} tariffs={tariffs} services={services} />
      </main>
    </>
  )
}
