import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit AOG Case",
  description: "Update Aircraft-On-Ground priority, milestones, and dispatch recovery actions.",
  index: false,
})

export const dynamic = "force-dynamic"
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }

const CRIT = ["low", "medium", "high", "critical"].map(v => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }))

export default async function EditAogCasePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "manage:anga")) redirect("/dashboard/anga/aog")
  const { id } = await params
  const [c, off] = await Promise.all([
    angaGet<AngaRow>(`/aog-cases/${encodeURIComponent(id)}`).catch(or404),
    angaGet<{ officers: { id: string; name: string }[] }>("/officers").catch(() => ({ officers: [] })),
  ])
  return (
    <>
      <Header title={`Edit AOG ${String(c.aircraftReg ?? "")}`} />
      <main className="g-main">
        <p style={{ color: "var(--g-text-muted)", fontSize: 13, maxWidth: 820 }}>Milestones move only by advancing the case, so the SLA history stays true. An AOG case has no draft, so it isn&apos;t deleted; it closes when delivered.</p>
        <RecordForm
          endpoint={`/api/anga/aog-cases/${id}`}
          backHref="/dashboard/anga/aog"
          backLabel="Back to AOG desk"
          initial={c}
          blankAs="empty"
          fields={[
            { name: "aircraftReg", label: "Aircraft registration", required: true },
            { name: "aircraftType", label: "Aircraft type" },
            { name: "operator", label: "Operator" },
            { name: "station", label: "Station" },
            { name: "pnRequired", label: "Part number required" },
            { name: "criticality", label: "Criticality", type: "select", options: CRIT, required: true },
            { name: "assignedOfficerId", label: "Officer", type: "select", options: off.officers.map(o => ({ value: o.id, label: o.name })) },
            { name: "targetResolutionAt", label: "Target resolution", type: "datetime" },
            { name: "notes", label: "Notes", type: "textarea", wide: true },
          ]}
        />
      </main>
    </>
  )
}
