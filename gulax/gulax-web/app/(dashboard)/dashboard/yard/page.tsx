import "./yard.css"
import Link from "next/link"
import { redirect } from "next/navigation"
import { MapPin } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listBranches } from "@/lib/data/branches"
import { getBoard, getSpaces, getTariffs, getWashServices } from "@/lib/data/yard"
import { AddonGate, addonsOn } from "@/components/yard-addon/addon-gate"
import { YardBoard } from "./yard-board"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Yard & Parking",
  description: "Yard bays, vehicles on site and parking charges.",
  index: false,
})

export default async function YardPage({ searchParams }: { searchParams: Promise<{ branch?: string; plate?: string; vehicleId?: string; jobId?: string }> }) {
  const { branch, plate, vehicleId, jobId } = await searchParams
  const on = await addonsOn()
  if (!on.yard && on.wash) redirect(`/dashboard/yard/wash${branch ? `?branch=${encodeURIComponent(branch)}` : ""}`)
  if (!on.yard) return <AddonGate needs={["yard", "wash"]}>{null}</AddonGate>
  const session = await auth()
  const isManager = !!session && can(session.user.role, "manage:settings")
  const branches = await listBranches()
  const current = branches.find(b => b.id === branch) ?? branches[0]

  if (!current) {
    return (
      <>
        <Header title="Yard & Parking" />
        <main className="g-main">
          <div className="g-card g-empty">
            <span className="g-empty-icon"><MapPin size={22} /></span>
            <div className="g-empty-title">No branch yet</div>
            <p className="g-empty-desc">The yard belongs to a branch. Add your first branch in Settings ▸ Locations.</p>
            <Link href="/dashboard/settings/locations" className="g-btn g-btn-primary">Add a branch</Link>
          </div>
        </main>
      </>
    )
  }

  const [board, spaces, tariffs, washServices] = await Promise.all([
    getBoard(current.id),
    getSpaces(current.id),
    getTariffs(current.id).catch(() => []),
    on.wash ? getWashServices(current.id).catch(() => []) : [],
  ])

  return (
    <>
      <Header title="Yard & Parking" />
      <main className="g-main yp-main">
        <YardBoard
          key={current.id}
          branchId={current.id}
          branchName={current.name}
          branches={branches.map(b => ({ id: b.id, name: b.name }))}
          board={board}
          spaces={spaces}
          tariffs={tariffs}
          washServices={washServices}
          isManager={isManager}
          initialPlate={plate}
          initialVehicleId={vehicleId}
          initialJobId={jobId}
        />
      </main>
    </>
  )
}
