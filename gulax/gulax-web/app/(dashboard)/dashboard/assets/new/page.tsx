import Link from "next/link"
import { redirect } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { listBranches } from "@/lib/data/branches"
import { listVehicles } from "@/lib/data/vehicles"
import { listCustomers } from "@/lib/data/customers"
import { isAssetManager } from "../roles"
import { NewAssetForm, type EnabledIndustry } from "./new-asset-form"
import { gulaxApi } from "@/lib/hudumika/gulax-api"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Add equipment",
  description: "Add a vehicle, machine, vessel or aircraft to Fleet & Equipment and start its service record.",
  index: false,
})

/** The workspace's enabled industries, in its own words; empty (only "Other equipment") if they can't be read. */
async function enabledIndustries(): Promise<EnabledIndustry[]> {
  try {
    const d = await gulaxApi.get<{ workspace_industries?: { industry_key: string; display_name: string; is_enabled: boolean }[] }>("/v1/gulax/industries")
    return (d.workspace_industries ?? []).filter(i => i.is_enabled).map(i => ({ key: i.industry_key, name: i.display_name }))
  } catch {
    return []
  }
}

export default async function NewAssetPage({ searchParams }: { searchParams: Promise<{ vehicle?: string; type?: string }> }) {
  const session = await auth()
  if (!isAssetManager(session?.user.role)) redirect("/dashboard/assets")
  const { vehicle, type } = await searchParams
  const [branches, vehicles, customers, industries] = await Promise.all([listBranches(), listVehicles(), listCustomers(), enabledIndustries()])
  return (
    <>
      <Header title="Add equipment" actions={<Link href="/dashboard/assets" className="g-btn g-btn-outline g-btn-sm"><ArrowLeft size={14} /> Fleet &amp; Equipment</Link>} />
      <main className="g-main aw-main">
        <NewAssetForm
          branches={branches.map(b => ({ id: b.id, name: b.name }))}
          vehicles={vehicles.map(v => ({ id: v.id, label: `${v.plate} · ${[v.make, v.model, v.year].filter(Boolean).join(" ")}`, plate: v.plate, name: [v.make, v.model].filter(Boolean).join(" "), make: v.make ?? "", model: v.model ?? "", year: v.year ?? null, vin: v.vin ?? null, customerId: v.customerId, mileage: v.mileage }))}
          customers={customers.map(c => ({ id: c.id, name: c.name }))}
          industries={industries}
          preselectVehicle={vehicle ?? null}
          preselectType={type ?? null}
        />
      </main>
    </>
  )
}
