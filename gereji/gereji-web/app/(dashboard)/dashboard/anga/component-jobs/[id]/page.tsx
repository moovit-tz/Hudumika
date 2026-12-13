import Link from "next/link"
import { notFound } from "next/navigation"
import { ArrowLeft } from "lucide-react"
import { Header } from "@/components/layout/header"
import { getComponentJob } from "@/lib/data/specialist"
import { HudumikaError } from "@/lib/hudumika/client"
import { JobActions } from "../component-job-forms"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Component job",
  description: "Component job workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
const dt = (s: string | null) => (s ? new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "—")

export default async function ComponentJobPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d = await getComponentJob(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!d) notFound()
  const { job: j, findings, release_attempts: attempts } = d
  return (
    <>
      <Header title={j.job_number} />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <Link href="/dashboard/anga/component-jobs" className="g-btn g-btn-ghost g-btn-sm" style={{ marginBottom: 10 }}><ArrowLeft size={15} /> Component jobs</Link>
          <h2 className="jc-page-title">{j.job_number} · <span className="g-mono">{j.pn}</span>{j.serial ? ` S/N ${j.serial}` : ""}</h2>
          <p className="jc-page-sub">{j.part_description} · ATA {j.ata_chapter ?? "—"} · {j.work_type} · condition <span className="g-mono">{j.condition}</span></p>
          <p className="g-td-sm" style={{ margin: 0 }}>{j.work_scope}</p>
        </div>
        {j.status === "open" && <div className="jc-page-actions">
          <Link href={`/dashboard/anga/component-jobs/${j.id}/edit`} className="g-btn g-btn-outline">Edit work order</Link>
          {findings.length === 0 && attempts.length === 0 && <DeleteRecordButton endpoint={`/api/specialist/anga/component-jobs/${j.id}`} size="md" confirmText={`Remove ${j.job_number}? Nothing has been recorded on it yet.`} doneHref="/dashboard/anga/component-jobs" />}
        </div>}
        </div></div>
        <div className="est-grid">
          <div style={{ display: "grid", gap: 16, alignContent: "start", minWidth: 0 }}>
            <JobActions id={j.id} status={j.status} findings={findings} />
            <section className="g-card" aria-labelledby="cj-f">
              <div className="g-card-header"><h2 id="cj-f">Findings</h2></div>
              {findings.length === 0 ? <p className="g-td-muted" style={{ padding: "0 16px 12px", margin: 0 }}>None raised.</p> : (
                <ul style={{ listStyle: "none", margin: 0, padding: "0 16px 12px", display: "grid", gap: 8 }}>
                  {findings.map(f => <li key={f.id}><span className={`g-badge ${f.status === "open" ? "g-badge-red" : "g-badge-green"}`}>{f.status === "open" ? "Open" : "Rectified"}</span> {f.description}
                    {f.rectification && <div className="g-td-sm">{f.rectification} · {dt(f.closed_at)}</div>}</li>)}
                </ul>)}
            </section>
          </div>
          <aside>
            <section className="g-card" aria-labelledby="cj-r">
              <div className="g-card-header"><h2 id="cj-r">Release attempts</h2><span className="g-td-muted">Kept permanently</span></div>
              {attempts.length === 0 ? <p className="g-td-muted" style={{ padding: "0 16px 12px", margin: 0 }}>Not attempted yet.</p> : (
                <ol style={{ listStyle: "none", margin: 0, padding: "0 16px 12px", display: "grid", gap: 10 }}>
                  {attempts.map(a => <li key={a.id}><span className={`g-badge ${a.outcome === "released" ? "g-badge-green" : "g-badge-red"}`}>{a.outcome === "released" ? "Released" : "Blocked"}</span>
                    {" "}{a.release_type.replace(/_/g, " ")} · {a.attempted_by_name ?? "—"} · {dt(a.created_at)}
                    {a.authorisation_ref && <div className="g-td-sm">Under authorisation {a.authorisation_ref}</div>}
                    {a.reasons.length > 0 && <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 13 }}>{a.reasons.map(r => <li key={r}>{r}</li>)}</ul>}</li>)}
                </ol>)}
            </section>
          </aside>
        </div>
      </main>
    </>
  )
}
