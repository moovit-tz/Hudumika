import Link from "next/link"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { listComponentJobs, listCertifyingStaff } from "@/lib/data/specialist"
import { NewComponentJob, GrantAuthorisation } from "./component-job-forms"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Component jobs",
  description: "Component jobs workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
const STATUS: Record<string, [string, string]> = { open: ["Open", "g-badge-yellow"], work_complete: ["Awaiting release", "g-badge-blue"], released: ["Released", "g-badge-green"], scrapped: ["Scrapped", "g-badge-gray"] }

export default async function ComponentJobsPage() {
  const session = await auth()
  const role = session?.user.role
  const quality = role === "owner" || role === "super_admin"
  const [{ jobs, units }, staff] = await Promise.all([listComponentJobs(), listCertifyingStaff()])
  const today = new Date().toISOString().slice(0, 10)
  return (
    <>
      <Header title="Component jobs" />
      <main className="g-main">
        <div className="jc-page-head"><div className="jc-page-head-inner"><div>
          <h2 className="jc-page-title">Component <span className="jc-page-title-accent">jobs</span></h2>
          <p className="jc-page-sub">Inspection, repair and overhaul of aviation components. Release to service needs every finding closed and a certifying engineer, other than whoever did the work, authorised for the form and ATA chapter.</p>
        </div></div></div>
        <div className="est-grid">
          <section className="g-card g-table-wrap" style={{ padding: 0, minWidth: 0 }} aria-label="Component jobs">
            {jobs.length === 0 ? <div className="g-empty"><div className="g-empty-title">No component jobs yet</div></div> : (
              <table className="g-table">
                <thead><tr><th>Job</th><th>Part</th><th>Work</th><th>Findings open</th><th>Status</th></tr></thead>
                <tbody>{jobs.map(j => (
                  <tr key={j.id}>
                    <td className="g-mono"><Link href={`/dashboard/anga/component-jobs/${j.id}`}>{j.job_number}</Link></td>
                    <td><span className="g-mono">{j.pn}</span>{j.serial ? <span className="g-td-sm"> · S/N {j.serial}</span> : null}<div className="g-td-sm">{j.part_description}</div></td>
                    <td className="g-td-sm">{j.work_type}</td>
                    <td>{j.open_findings > 0 ? <span className="g-badge g-badge-red">{j.open_findings}</span> : "None"}</td>
                    <td><span className={`g-badge ${STATUS[j.status]?.[1] ?? "g-badge-gray"}`}>{STATUS[j.status]?.[0] ?? j.status}</span></td>
                  </tr>))}</tbody>
              </table>)}
          </section>
          <aside style={{ display: "grid", gap: 16, alignContent: "start" }}>
            <NewComponentJob units={units.map(u => ({ id: u.id, label: `${u.pn}${u.serial ? ` · S/N ${u.serial}` : ""} · ${u.condition}` }))} />
            <section className="g-card" aria-labelledby="cs-h">
              <div className="g-card-header"><h2 id="cs-h">Certifying staff</h2></div>
              <ul style={{ listStyle: "none", margin: 0, padding: "0 16px 12px", display: "grid", gap: 8 }}>
                {staff.staff.length === 0 && <li className="g-td-sm">Nobody is authorised to release yet.</li>}
                {staff.staff.map(s => {
                  const current = !s.revoked_at && s.valid_from <= today && s.valid_to >= today
                  return <li key={s.id}><strong>{s.name}</strong> <span className="g-mono g-td-sm">{s.authorisation_ref}</span>
                    <div className="g-td-sm">{s.release_types.map(t => t.replace(/_/g, " ")).join(", ")} · {s.ata_chapters.length ? `ATA ${s.ata_chapters.join(", ")}` : "all chapters"} · until {s.valid_to}
                      {!current && <span className="g-badge g-badge-red" style={{ marginLeft: 6 }}>Not current</span>}</div></li>
                })}
              </ul>
              {quality && <GrantAuthorisation users={staff.users.filter(u => u.id !== session?.user.id)} />}
            </section>
          </aside>
        </div>
      </main>
    </>
  )
}
