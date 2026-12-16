import { redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { addonsOn } from "@/components/yard-addon/addon-gate"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listBranches } from "@/lib/data/branches"
import { getSpaces, getVisit, getWashServices } from "@/lib/data/yard"
import { WashDay } from "./wash-day"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Wash Bays",
  description: "The day's washes: book, start, finish and bill each one.",
  index: false,
})

export default async function WashPage({ searchParams }: { searchParams: Promise<{ branch?: string; visit?: string }> }) {
  const on = await addonsOn()
  if (!on.wash) return null // the layout offers to turn it on
  const sp = await searchParams
  const session = await auth()
  const branches = await listBranches()
  const branch = branches.find(b => b.id === sp.branch) ?? branches[0]
  if (!branch) redirect("/dashboard/settings/locations")
  const [services, spaces, visit] = await Promise.all([
    getWashServices(branch.id),
    getSpaces(branch.id),
    on.yard && sp.visit && /^[0-9a-f-]{36}$/i.test(sp.visit) ? getVisit(sp.visit).catch(() => null) : null,
  ])
  return (
    <>
      <Header title="Wash Bays" />
      <main className="g-main ysu-main">
        <WashDay
          key={branch.id}
          branchId={branch.id}
          branches={branches.map(b => ({ id: b.id, name: b.name }))}
          services={services}
          lanes={spaces.filter(s => s.space_type === "wash_lane").map(s => ({ id: s.id, code: s.code, closed: !s.active || !!s.blocked_reason }))}
          isManager={!!session && can(session.user.role, "manage:settings")}
          visit={visit ? { id: visit.visit.id, number: visit.visit.visit_number, registration: visit.visit.registration, customer: visit.customer ? { id: visit.customer.id, name: visit.customer.name } : null } : null}
        />
      </main>
    </>
  )
}
