import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Aviation Stock Unit",
  description: "Update serialized aviation stock unit condition, trace certificates, and bin placement.",
  index: false,
})

export const dynamic = "force-dynamic"
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }


export default async function EditStockUnitPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga/inventory")
  const { id } = await params
  const [u, locations] = await Promise.all([
    angaGet<AngaRow>(`/stock-units/${encodeURIComponent(id)}`).catch(or404),
    angaGet<AngaRow[]>("/locations").catch(() => [] as AngaRow[]),
  ])
  const loc = (l: AngaRow) => [l.warehouse, l.zone, l.rack, l.shelf, l.bin].filter(Boolean).join(" · ") || String(l.code ?? l.id)
  return (
    <>
      <Header title={`Edit stock unit${u.serial ? ` ${String(u.serial)}` : ""}`} />
      <main className="g-main">
        <p style={{ color: "var(--g-text-muted)", fontSize: 13, maxWidth: 820 }}>Condition, ownership, customs status and availability change only through a transition on the unit, so each move is checked and audited. Stock is never deleted; scrap or sell it instead.</p>
        <RecordForm
          endpoint={`/api/anga/stock-units/${id}`}
          backHref={`/dashboard/anga/inventory/${id}`}
          backLabel="Back to unit"
          initial={u}
          fields={[
            { name: "locationId", label: "Location", type: "select", options: locations.map(l => ({ value: String(l.id), label: loc(l) })) },
            { name: "lotNumber", label: "Lot number" },
            { name: "tsnHours", label: "TSN (hours)", type: "number", min: 0 },
            { name: "csnCycles", label: "CSN (cycles)", type: "number", min: 0 },
            { name: "tsoHours", label: "TSO (hours)", type: "number", min: 0 },
            { name: "csoCycles", label: "CSO (cycles)", type: "number", min: 0 },
            { name: "lastShopVisitAt", label: "Last shop visit", type: "date" },
            { name: "warrantyExpiresAt", label: "Warranty expires", type: "date" },
            { name: "shelfLifeExpiry", label: "Shelf life expiry", type: "date" },
            { name: "notes", label: "Notes", type: "textarea", wide: true },
          ]}
        />
      </main>
    </>
  )
}
