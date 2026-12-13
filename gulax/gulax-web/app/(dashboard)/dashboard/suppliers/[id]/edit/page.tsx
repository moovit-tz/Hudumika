import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getSupplier } from "@/lib/data/suppliers"
import { HudumikaError } from "@/lib/hudumika/client"
import { buildPageMetadata } from "@/lib/seo"

const TERMS = [["cod", "Cash on delivery"], ["prepaid", "Prepaid"], ["net_15", "15 days"], ["net_30", "30 days"], ["net_60", "60 days"], ["net_90", "90 days"]].map(([value, label]) => ({ value, label }))
const STATUS = [["active", "Active"], ["inactive", "Inactive"], ["blocked", "Blocked"]].map(([value, label]) => ({ value, label }))

export const metadata = buildPageMetadata({
  title: "Edit Supplier",
  description: "Update spare-parts supplier contacts, lead times, and approved catalog terms.",
  index: false,
})

export default async function EditSupplierPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const s = await getSupplier(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!s) notFound()
  return (
    <>
      <Header title={`Edit ${s.name}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/suppliers/${id}`}
          backHref="/dashboard/suppliers"
          backLabel="Back to suppliers"
          initial={s}
          fields={[
            { name: "name", label: "Name", required: true },
            { name: "contact_name", label: "Contact person" },
            { name: "phone", label: "Phone", type: "tel" },
            { name: "email", label: "Email", type: "email" },
            { name: "address", label: "Address", wide: true },
            { name: "city", label: "City" },
            { name: "country", label: "Country" },
            { name: "tax_id", label: "Tax ID (TIN)" },
            { name: "currency", label: "Currency", placeholder: "TZS" },
            { name: "payment_terms", label: "Payment terms", type: "select", options: TERMS },
            { name: "status", label: "Status", type: "select", options: STATUS, required: true },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />
      </main>
    </>
  )
}
