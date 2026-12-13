import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getPolicy } from "@/lib/data/insurance"
import { buildPageMetadata } from "@/lib/seo"

const COVER = [
  { value: "comprehensive", label: "Comprehensive" },
  { value: "tpft", label: "Third party, fire & theft" },
  { value: "tpo", label: "Third party only" },
  { value: "act_only", label: "Act only" },
]
const STATUS = ["draft", "active", "lapsed", "expired", "cancelled"].map(s => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))

export const metadata = buildPageMetadata({
  title: "Edit Policy",
  description: "Amend policy cover dates, insured sum, endorsements, or renewal terms.",
  index: false,
})

export default async function EditPolicyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const res = await getPolicy(id)
  if (!res) notFound()
  const p = res.row.policy
  return (
    <>
      <Header title={`Edit ${p.policyNo}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/insurance/policies/${id}`}
          backHref={`/dashboard/insurance/policies/${id}`}
          backLabel="Back to policy"
          initial={{ ...p, startDate: p.startDate?.toISOString() ?? null, expiryDate: p.expiryDate?.toISOString() ?? null }}
          fields={[
            { name: "insurer", label: "Insurer", required: true },
            { name: "coverType", label: "Cover", type: "select", options: COVER, required: true },
            { name: "sumInsured", label: `Sum insured (${p.currency})`, type: "number", min: 0 },
            { name: "premium", label: `Premium (${p.currency})`, type: "number", min: 0 },
            { name: "startDate", label: "Cover starts", type: "date", required: true },
            { name: "expiryDate", label: "Cover ends", type: "date", required: true },
            { name: "status", label: "Status", type: "select", options: STATUS, required: true },
            { name: "notes", label: "Notes", type: "textarea" },
          ]}
        />
      </main>
    </>
  )
}
