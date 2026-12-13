import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit Aviation Quote",
  description: "Revise commercial aviation spares quotation line items and lead times.",
  index: false,
})

export const dynamic = "force-dynamic"
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }


export default async function EditAngaQuotePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga/quotes")
  const { id } = await params
  const q = await angaGet<AngaRow>(`/quotes/${encodeURIComponent(id)}`).catch(or404)
  if (q.status !== "draft") redirect("/dashboard/anga/quotes")
  return (
    <>
      <Header title={`Edit ${String(q.number ?? "quote")}`} />
      <main className="g-main">
        <p style={{ color: "var(--g-text-muted)", fontSize: 13, maxWidth: 820 }}>Only a draft can be edited. Totals come from the lines; once a quote is sent, make a new version instead.</p>
        <RecordForm
          endpoint={`/api/anga/quotes/${id}`}
          backHref="/dashboard/anga/quotes"
          backLabel="Back to quotes"
          initial={q}
          fields={[
            { name: "currency", label: "Currency", required: true },
            { name: "fxRate", label: "FX rate", type: "number", min: 0 },
            { name: "fxBufferPercent", label: "FX buffer (%)", type: "number", min: 0 },
            { name: "validUntil", label: "Valid until", type: "date" },
            { name: "notes", label: "Notes", type: "textarea", wide: true },
          ]}
        />
      </main>
    </>
  )
}
