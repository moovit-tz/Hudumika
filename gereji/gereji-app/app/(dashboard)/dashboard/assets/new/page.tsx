import Link from "next/link"
import { redirect } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { listBranches } from "@/lib/data/branches"
import { listVehicles } from "@/lib/data/vehicles"
import { listCustomers } from "@/lib/data/customers"
import { isAssetManager } from "../roles"
import { NewAssetForm } from "./new-asset-form"

export const metadata = { title: "New asset passport" }

export default async function NewAssetPage({ searchParams }: { searchParams: Promise<{ vehicle?: string }> }) {
  const session = await auth()
  if (!isAssetManager(session?.user.role)) redirect("/dashboard/assets")
  const { vehicle } = await searchParams
  const [branches, vehicles, customers] = await Promise.all([listBranches(), listVehicles(), listCustomers()])
  return (
    <>
      <Header title="New asset passport" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/assets" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Passports</Link>
          <h1 className="jc-page-title">New asset passport</h1>
          <p className="jc-page-sub">Record the asset as it was when you took it on. Its meter then and what it cost are the start of its lifetime cost; later changes are recorded on the passport as events.</p>
        </div></div></div>
        <NewAssetForm
          branches={branches.map(b => ({ id: b.id, name: b.name }))}
          vehicles={vehicles.map(v => ({ id: v.id, label: `${v.plate} · ${[v.make, v.model, v.year].filter(Boolean).join(" ")}`, plate: v.plate, name: [v.make, v.model].filter(Boolean).join(" "), customerId: v.customerId, mileage: v.mileage }))}
          customers={customers.map(c => ({ id: c.id, name: c.name }))}
          preselectVehicle={vehicle ?? null}
        />
      </main>
    </>
  )
}
