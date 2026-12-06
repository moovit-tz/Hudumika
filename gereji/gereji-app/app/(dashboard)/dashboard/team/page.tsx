import { requirePermission } from "@/lib/require-permission"
import { auth } from "@/lib/auth"
import { Header } from "@/components/layout/header"
import { UserCog, ExternalLink } from "lucide-react"
import { formatDate } from "@/lib/utils"
import { listTeam } from "@/lib/data/team"
import { ROLE_LABELS } from "@/lib/permissions"

export const metadata = { title: "Team" }

const roleBadge: Record<string, string> = {
  owner: "g-badge-purple", admin: "g-badge-blue", mechanic: "g-badge-green", receptionist: "g-badge-yellow",
}

export default async function TeamPage() {
  await requirePermission("view:team")
  const session = await auth()
  const members = await listTeam()
  const hudumikaUrl = (process.env.HUDUMIKA_WEB_URL ?? process.env.ONDI_ISSUER ?? "").replace(/\/+$/, "")
  const active = members.filter(m => m.active)

  return (
    <>
      <Header title="Team" />
      <main className="g-main">
        <div className="jc-page-head">
          <div className="jc-page-head-inner">
            <div>
              <h1 className="jc-page-title">Team</h1>
              <p className="jc-page-sub">{active.length} active people in this workspace. People and roles are managed once, in Hudumika, so access is the same in every app.</p>
            </div>
            <div className="jc-page-actions">
              <a href={`${hudumikaUrl}/workspace/team`} target="_blank" rel="noreferrer" className="g-btn g-btn-primary"><ExternalLink size={15} /> Invite or change roles</a>
            </div>
          </div>
        </div>
        <div className="g-card" style={{ padding: 0 }}>
          {members.length === 0 ? (
            <div className="g-empty"><span className="g-empty-icon"><UserCog size={22} /></span><div className="g-empty-title">No team members</div></div>
          ) : (
            <div className="g-table-wrap">
              <table className="g-table">
                <thead><tr><th>Name</th><th>Email</th><th>Gereji role</th><th>Hudumika role</th><th>Open jobs</th><th>Joined</th></tr></thead>
                <tbody>
                  {members.map(m => {
                    const initials = m.name ? m.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2) : "?"
                    return (
                      <tr key={m.id} style={m.active ? undefined : { opacity: 0.55 }}>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            {m.avatarUrl
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={m.avatarUrl} alt="" width={32} height={32} style={{ borderRadius: "50%", objectFit: "cover" }} />
                              : <div className="g-avatar" style={{ width: 32, height: 32, fontSize: 12 }} aria-hidden="true">{initials}</div>}
                            <div>
                              <div style={{ fontWeight: 700 }}>{m.name ?? "—"}</div>
                              {m.id === session?.user.id && <div className="g-td-sm">You</div>}
                              {!m.active && <div className="g-td-sm">Deactivated</div>}
                            </div>
                          </div>
                        </td>
                        <td className="g-td-muted">{m.email ?? "—"}</td>
                        <td>{m.role ? <span className={`g-badge ${roleBadge[m.role] ?? "g-badge-gray"}`}>{ROLE_LABELS[m.role] ?? m.role}</span> : <span className="g-badge g-badge-gray">No Gereji access</span>}</td>
                        <td className="g-td-muted">{m.hudumikaRole.replace(/_/g, " ").toLowerCase()}</td>
                        <td>{m.openJobs || "—"}</td>
                        <td className="g-td-muted">{formatDate(m.createdAt)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>
    </>
  )
}
