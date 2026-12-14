import "./yard.css"
import Link from "next/link"
import { MapPin } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listBranches } from "@/lib/data/branches"
import { getBoard, getSpaces, getTariffs, getWashServices } from "@/lib/data/yard"
import { YardBoard } from "./yard-board"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Yard & wash",
  description: "Yard & wash management for Gulax Yard zones, parking slots, and hourly wash bays.",
  index: false,
})

export default async function YardPage({ searchParams }: { searchParams: Promise<{ branch?: string; plate?: string; vehicleId?: string; jobId?: string }> }) {
  const { branch, plate, vehicleId, jobId } = await searchParams
  const session = await auth()
  const isManager = !!session && can(session.user.role, "manage:settings")
  const branches = await listBranches()
  const current = branches.find(b => b.id === branch) ?? branches[0]

  if (!current) {
    return (
      <>
        <Header title="Yard & wash" />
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
    getWashServices(current.id).catch(() => []),
  ])

  return (
    <>
      <Header title="Yard & wash" />
      <main className="g-main">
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
