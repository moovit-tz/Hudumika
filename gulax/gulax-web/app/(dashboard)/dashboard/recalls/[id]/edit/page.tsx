import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getRecall } from "@/lib/data/recalls"
import { HudumikaError } from "@/lib/hudumika/client"
import { buildPageMetadata } from "@/lib/seo"

const SEVERITY = ["safety", "quality", "regulatory", "precautionary"].map(s => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))

export const metadata = buildPageMetadata({
  title: "Edit Recall Campaign",
  description: "Modify manufacturer recall applicability, remedy actions, and affected serial ranges.",
  index: false,
})

export default async function EditRecallPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const d = await getRecall(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!d) notFound()
  const r = d.recall
  return (
    <>
      <Header title={`Edit ${r.recall_number}`} />
      <main className="g-main">
        <p style={{ color: "var(--g-text-muted)", fontSize: 13, maxWidth: 820 }}>
          {d.item.name} · batches {r.batch_nos.join(", ")}. The item and batches can&apos;t change because they hold the stock; open a new recall for other batches.
        </p>
        <RecordForm
          endpoint={`/api/stock-trace/recalls/${id}`}
          backHref={`/dashboard/recalls/${id}`}
          backLabel="Back to recall"
          initial={{ ...r }}
          fields={[
            { name: "issuer", label: "Issued by", required: true },
            { name: "issuer_reference", label: "Issuer reference" },
            { name: "severity", label: "Severity", type: "select", options: SEVERITY, required: true },
            { name: "reason", label: "Reason", type: "textarea", required: true },
            { name: "remedy", label: "Remedy", type: "textarea" },
          ]}
        />
      </main>
    </>
  )
}
