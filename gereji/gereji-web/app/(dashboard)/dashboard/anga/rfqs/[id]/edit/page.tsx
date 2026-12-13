import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Aviation RFQ",
  description: "Update airline RFQ specifications, AOG urgency, and requested certification trace.",
  index: false,
})

export const dynamic = "force-dynamic"
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }


export default async function EditRfqPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga/rfqs")
  const { id } = await params
  const [r, customers] = await Promise.all([
    angaGet<AngaRow>(`/rfqs/${encodeURIComponent(id)}`).catch(or404),
    angaGet<AngaRow[]>("/customers").catch(() => [] as AngaRow[]),
  ])
  return (
    <>
      <Header title={`Edit ${String(r.number ?? "RFQ")}`} />
      <main className="g-main">
        <p style={{ color: "var(--g-text-muted)", fontSize: 13, maxWidth: 820 }}>Status changes from the RFQ board. Lines stay as received.</p>
        <RecordForm
          endpoint={`/api/anga/rfqs/${id}`}
          backHref="/dashboard/anga/rfqs"
          backLabel="Back to RFQs"
          initial={r}
          fields={[
            { name: "customerId", label: "Customer", type: "select", options: customers.map(c => ({ value: String(c.id), label: String(c.name) })) },
            { name: "aircraftReg", label: "Aircraft registration" },
            { name: "requiredBy", label: "Required by", type: "date" },
            { name: "aogFlag", label: "Aircraft on ground", type: "checkbox" },
            { name: "notes", label: "Notes", type: "textarea", wide: true },
          ]}
        />
      </main>
    </>
  )
}
