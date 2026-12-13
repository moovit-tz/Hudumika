import { notFound, redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getComponentJob } from "@/lib/data/specialist"
import { HudumikaError } from "@/lib/hudumika/client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit component job",
  description: "Edit component job workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})

const TYPES = ["inspection", "test", "repair", "overhaul", "modification"].map(v => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))

export default async function EditComponentJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d = await getComponentJob(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!d) notFound()
  if (d.job.status !== "open") redirect(`/dashboard/anga/component-jobs/${id}`)
  return (
    <>
      <Header title={`Edit ${d.job.job_number}`} />
      <main className="g-main">
        <RecordForm
          endpoint={`/api/specialist/anga/component-jobs/${id}`}
          backHref={`/dashboard/anga/component-jobs/${id}`}
          backLabel="Back to job"
          initial={{ ...d.job }}
          fields={[
            { name: "work_type", label: "Work type", type: "select", options: TYPES, required: true },
            { name: "work_scope", label: "Work scope", type: "textarea", wide: true, required: true },
          ]}
        />
      </main>
    </>
  )
}
