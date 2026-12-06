import Link from "next/link"
import { MapPin, Settings2, Droplets } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listBranches } from "@/lib/data/branches"
import { getBoard, getSpaces } from "@/lib/data/yard"
import { YardBoard } from "./yard-board"

export const metadata = { title: "Yard & wash" }

export default async function YardPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const { branch } = await searchParams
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

  const [board, spaces] = await Promise.all([getBoard(current.id), getSpaces(current.id)])
  return (
    <>
      <Header title="Yard & wash" />
      <main className="g-main" style={{ maxWidth: "none" }}>
        <div className="jc-page-head"><div className="jc-page-head-inner">
          <div>
            <h1 className="jc-page-title">Yard <span className="jc-page-title-accent">&amp; wash</span></h1>
            <p className="jc-page-sub">Where every vehicle is now, what happens next, and what is due today at {current.name}.</p>
          </div>
          <div className="jc-page-actions">
            {branches.length > 1 && (
              <form action="/dashboard/yard"><select name="branch" className="g-select" defaultValue={current.id} aria-label="Branch">
                {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                <button className="g-btn g-btn-outline" type="submit" style={{ marginLeft: 8 }}>Switch</button></form>
            )}
            <Link href={`/dashboard/yard/wash?branch=${current.id}`} className="g-btn g-btn-outline"><Droplets size={15} /> Book a wash</Link>
            {isManager && <Link href={`/dashboard/yard/setup?branch=${current.id}`} className="g-btn g-btn-ghost"><Settings2 size={15} /> Setup</Link>}
          </div>
        </div></div>
        <YardBoard branchId={current.id} board={board} spaces={spaces} />
      </main>
    </>
  )
}
