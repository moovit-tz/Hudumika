import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getVisit } from "@/lib/data/yard"
import { HudumikaError } from "@/lib/hudumika/client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit visit",
  description: "Edit visit management for Gulax Yard zones, parking slots, and hourly wash bays.",
  index: false,
})

const SIZES = ["small", "medium", "large", "heavy"].map(s => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))

export default async function EditVisitPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d = await getVisit(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!d) notFound()
  const v = d.visit
  const expected = v.status === "expected"
  return (
    <>
      <Header title={`Edit ${v.visit_number}`} />
      <main className="g-main">
        <p style={{ color: "var(--g-text-muted)", fontSize: 13, maxWidth: 820 }}>
          {expected
            ? "The registration can change until the vehicle arrives."
            : "The vehicle is on site, so its registration is fixed. Driver, size and next action can still change."}
        </p>
        <RecordForm
          endpoint={`/api/yard/visits/${id}`}
          backHref={`/dashboard/yard/visits/${id}`}
          backLabel="Back to visit"
          initial={{ ...v }}
          fields={[
            ...(expected ? [{ name: "registration", label: "Registration", required: true }] : []),
            { name: "driver_name", label: "Driver name" },
            { name: "driver_phone", label: "Driver phone", type: "tel" as const },
            ...(expected ? [{ name: "expected_at", label: "Expected at", type: "datetime" as const }] : []),
            { name: "size_class", label: "Vehicle size", type: "select" as const, options: SIZES, required: true },
            { name: "next_action", label: "Next action", wide: true },
          ]}
        />
      </main>
    </>
  )
}
