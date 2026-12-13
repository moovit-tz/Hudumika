"use client"

import { useEffect, useMemo, useState } from "react"
import Link from "next/link"
import {
  Search,
  ExternalLink,
  UserCog,
  Briefcase,
  Check,
  Lock,
  ChevronLeft,
  ChevronRight,
  ArrowUpRight,
} from "lucide-react"
import { PageBanner } from "@/components/layout/header"
import { ROLE_LABELS, can, type Permission } from "@/lib/permissions"
import type { Member } from "@/lib/data/team"

type FilterKey = "all" | "active" | "management" | "technicians" | "inactive"

const ROLE_BADGE: Record<string, string> = {
  owner: "g-badge-purple",
  admin: "g-badge-blue",
  mechanic: "g-badge-green",
  receptionist: "g-badge-yellow",
  independent_fundi: "g-badge-green",
  aviation_quality: "g-badge-blue",
}

const CAPABILITY_CHECKS: {
  label: string
  view: Permission
  manage?: Permission
}[] = [
  { label: "Job Cards",     view: "view:jobcards",    manage: "manage:jobcards" },
  { label: "Vehicles",      view: "view:vehicles",    manage: "manage:vehicles" },
  { label: "Parts & Stock", view: "view:parts",       manage: "manage:parts" },
  { label: "Marketplace",   view: "view:marketplace", manage: "manage:marketplace" },
  { label: "Cover",         view: "view:insurance",   manage: "manage:insurance" },
  { label: "Capital",       view: "view:finance",     manage: "manage:finance" },
  { label: "ANGA Aviation", view: "view:anga",        manage: "manage:anga" },
  { label: "Billing",       view: "view:billing",     manage: "manage:billing" },
]

function initialsFor(name: string | null) {
  if (!name?.trim()) return "?"
  return name
    .trim()
    .split(/\s+/)
    .map(p => p[0])
    .join("")
    .toUpperCase()
    .slice(0, 2)
}

function fmtShortDate(iso: string) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return "—"
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })
}

export function TeamClient({
  members,
  currentUserId,
  hudumikaTeamUrl,
}: {
  members: Member[]
  currentUserId: string | null
  hudumikaTeamUrl: string
}) {
  const [filter, setFilter] = useState<FilterKey>("all")
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [selectedId, setSelectedId] = useState<string | null>(() => {
    const firstActive = members.find(m => m.active)
    return firstActive?.id ?? members[0]?.id ?? null
  })

  useEffect(() => {
    const onFilter = (e: Event) => {
      setQuery(String((e as CustomEvent).detail ?? ""))
      setPage(1)
    }
    window.addEventListener("gereji:filter-query", onFilter)
    return () => window.removeEventListener("gereji:filter-query", onFilter)
  }, [])

  const activeCount = useMemo(() => members.filter(m => m.active).length, [members])
  const inactiveCount = useMemo(() => members.filter(m => !m.active).length, [members])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return members.filter(m => {
      if (filter === "active" && !m.active) return false
      if (filter === "inactive" && m.active) return false
      if (filter === "management" && !["owner", "admin", "super_admin"].includes(m.role ?? "")) return false
      if (filter === "technicians" && !["mechanic", "independent_fundi", "aviation_quality"].includes(m.role ?? "")) return false
      if (!q) return true
      const hay = `${m.name ?? ""} ${m.email ?? ""} ${m.role ?? ""} ${m.hudumikaRole}`.toLowerCase()
      return hay.includes(q)
    })
  }, [members, filter, query])

  const pageSize = 6
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const pageItems = filtered.slice((safePage - 1) * pageSize, safePage * pageSize)

  const selected = useMemo(
    () => filtered.find(m => m.id === selectedId) ?? pageItems[0] ?? filtered[0] ?? null,
    [filtered, pageItems, selectedId],
  )

  const handleFilter = (next: FilterKey) => {
    setFilter(next)
    setPage(1)
  }

  return (
    <>
      <PageBanner
        title="Team"
        badge={`${activeCount} Active · ${members.length} Total`}
        actions={
          hudumikaTeamUrl ? (
            <a href={hudumikaTeamUrl} target="_blank" rel="noreferrer" className="g-btn g-btn-primary">
              <ExternalLink size={15} />
              Invite or change roles
            </a>
          ) : null
        }
      />

      <main className="g-main tm-chr-shell">
        {/* ── Filter & Search Bar ──────────────────────────────────────────── */}
        <section className="tm-chr-toolbar" aria-label="Team directory controls">
          <div className="tm-chr-chips" role="tablist" aria-label="Role filters">
            {(
              [
                ["all", `All (${members.length})`],
                ["active", `Active (${activeCount})`],
                ["management", "Owners & Admins"],
                ["technicians", "Technicians"],
                ["inactive", `Inactive (${inactiveCount})`],
              ] as [FilterKey, string][]
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className={`tm-chr-chip${filter === key ? " is-active" : ""}`}
                onClick={() => handleFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="tm-chr-controls">
            <label className="tm-chr-search" aria-label="Filter team members">
              <Search size={14} aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={e => {
                  setQuery(e.target.value)
                  setPage(1)
                }}
                placeholder="Search name, email, role..."
              />
            </label>
          </div>
        </section>

        {/* ── Paginated Member Cards + CRM Profile Summary ─────────────────── */}
        {filtered.length === 0 ? (
          <div className="tm-chr-profile" style={{ alignItems: "center", textAlign: "center", padding: "36px 20px" }}>
            <UserCog size={26} style={{ opacity: 0.45 }} />
            <div style={{ fontWeight: 700, color: "var(--tm-ink)" }}>No matching team members</div>
            <div style={{ fontSize: 12.5, color: "var(--tm-muted)" }}>
              Roles and invitations are synced once from Hudumika Workspace People.
            </div>
          </div>
        ) : (
          <section className="tm-chr-grid" aria-label="Team profiles">
            {/* Left: Paginated Member Cards (no table scrolling) */}
            <div className="tm-chr-list-col">
              <div className="tm-chr-cards">
                {pageItems.map(m => {
                  const initials = initialsFor(m.name)
                  const isSel = selected?.id === m.id
                  const badgeCls = m.role ? ROLE_BADGE[m.role] ?? "g-badge-gray" : "g-badge-gray"
                  return (
                    <button
                      key={m.id}
                      type="button"
                      className={`tm-chr-card${isSel ? " is-selected" : ""}${m.active ? "" : " is-inactive"}`}
                      onClick={() => setSelectedId(m.id)}
                    >
                      <div className="tm-chr-card-top">
                        <div className="tm-chr-avatar-wrap">
                          {m.avatarUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={m.avatarUrl} alt="" width={38} height={38} />
                          ) : (
                            <div className="tm-chr-avatar-disc" aria-hidden="true">{initials}</div>
                          )}
                          <span className={`tm-chr-presence${m.active ? " is-on" : ""}`} aria-hidden="true" />
                        </div>

                        <div className="tm-chr-identity">
                          <div className="tm-chr-name-row">
                            <span className="tm-chr-name">{m.name ?? "Unnamed User"}</span>
                            {m.id === currentUserId ? <span className="tm-chr-you">You</span> : null}
                          </div>
                          <div className="tm-chr-email">{m.email ?? "No email"}</div>
                        </div>
                      </div>

                      <div className="tm-chr-card-foot">
                        <span className={`g-badge ${badgeCls}`} style={{ fontSize: 10.5, padding: "2px 8px" }}>
                          {m.role ? ROLE_LABELS[m.role] ?? m.role : "No Gulax access"}
                        </span>
                        <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontWeight: 600 }}>
                          <Briefcase size={11} aria-hidden="true" />
                          {m.openJobs} job{m.openJobs === 1 ? "" : "s"}
                        </span>
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="tm-chr-pag">
                <span>
                  Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of {filtered.length}
                </span>
                <div className="tm-chr-pag-btns">
                  <button
                    type="button"
                    className="tm-chr-pag-btn"
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={safePage <= 1}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1).map(n => (
                    <button
                      key={n}
                      type="button"
                      className={`tm-chr-pag-btn${safePage === n ? " is-active" : ""}`}
                      onClick={() => setPage(n)}
                      aria-label={`Page ${n}`}
                    >
                      {n}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="tm-chr-pag-btn"
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    disabled={safePage >= totalPages}
                    aria-label="Next page"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>
            </div>

            {/* Right: Selected Member CRM Profile Summary */}
            {selected ? (
              <aside className="tm-chr-profile" aria-label="Selected member profile">
                <div>
                  <div className="tm-chr-prof-head">
                    {selected.avatarUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={selected.avatarUrl} alt="" width={50} height={50} className="tm-chr-prof-avatar" />
                    ) : (
                      <div className="tm-chr-prof-avatar" aria-hidden="true">
                        {initialsFor(selected.name)}
                      </div>
                    )}
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                        <h2 className="tm-chr-prof-title">{selected.name ?? "Unnamed User"}</h2>
                        <span className={`g-badge ${selected.active ? "g-badge-green" : "g-badge-gray"}`}>
                          {selected.active ? "Active" : "Deactivated"}
                        </span>
                      </div>
                      <div className="tm-chr-prof-sub">
                        {selected.email ?? "No email"} · Joined {fmtShortDate(selected.createdAt)}
                      </div>
                    </div>
                  </div>

                  <div className="tm-chr-metrics" style={{ marginTop: 12 }}>
                    <div className="tm-chr-metric-box">
                      <span className="tm-chr-metric-k">Open Jobs</span>
                      <span className="tm-chr-metric-v">{selected.openJobs}</span>
                    </div>
                    <div className="tm-chr-metric-box">
                      <span className="tm-chr-metric-k">Gulax Role</span>
                      <span className="tm-chr-metric-v">
                        {selected.role ? ROLE_LABELS[selected.role] ?? selected.role : "None"}
                      </span>
                    </div>
                    <div className="tm-chr-metric-box">
                      <span className="tm-chr-metric-k">Hudumika Role</span>
                      <span className="tm-chr-metric-v">{selected.hudumikaRole.replace(/_/g, " ").toLowerCase()}</span>
                    </div>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.05em", color: "var(--tm-muted)", marginBottom: 7 }}>
                    Workspace Permissions
                  </div>
                  <div className="tm-chr-perm-grid">
                    {CAPABILITY_CHECKS.map(cap => {
                      const canManage = cap.manage && selected.role ? can(selected.role, cap.manage) : false
                      const canView = selected.role ? can(selected.role, cap.view) : false
                      const enabled = canManage || canView
                      return (
                        <div key={cap.label} className={`tm-chr-perm-pill${enabled ? "" : " is-off"}`}>
                          <span>{cap.label}</span>
                          {enabled ? (
                            <span style={{ display: "inline-flex", alignItems: "center", gap: 3, fontSize: 10.5, color: "var(--st-green, #3f434b)" }}>
                              <Check size={11} />
                              {canManage ? "Manage" : "View"}
                            </span>
                          ) : (
                            <Lock size={11} style={{ color: "var(--tm-muted)" }} />
                          )}
                        </div>
                      )
                    })}
                  </div>
                </div>

                <div className="tm-chr-prof-actions">
                  {hudumikaTeamUrl ? (
                    <a
                      href={hudumikaTeamUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="g-btn g-btn-primary"
                      style={{ justifyContent: "center" }}
                    >
                      <ExternalLink size={14} />
                      Edit in Hudumika
                    </a>
                  ) : null}
                  <Link
                    href="/dashboard/jobcards"
                    className="g-btn g-btn-outline"
                    style={{ justifyContent: "center" }}
                  >
                    Open Job Cards
                    <ArrowUpRight size={14} />
                  </Link>
                </div>
              </aside>
            ) : null}
          </section>
        )}
      </main>
    </>
  )
}
