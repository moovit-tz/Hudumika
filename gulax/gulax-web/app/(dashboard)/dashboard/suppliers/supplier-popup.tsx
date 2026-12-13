"use client"

/**
 * One supplier, in a popup with tabs (no scrolling; lists page):
 *  - Overview: category (saved on change), contact, and "also a customer" (the CRM's reviewed
 *    same-company link; managers only, the server enforces it).
 *  - People: the supplier's CRM contacts. Attach someone already in CRM or add a new person
 *    (who becomes a real CRM contact). Removing only ends the link; the contact stays in CRM.
 *  - Notes & tasks: the supplier's CRM timeline (note / call / email / meeting) and follow-ups.
 *  - Link: the supplier's private price-list link (make / replace / withdraw).
 */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { DeleteRecordButton } from "@/components/ui/delete-record-button"
import { SUPPLIER_CATEGORIES } from "@/lib/supplier-categories"
import {
  Ban, Building2, Check, ChevronLeft, ChevronRight, Copy, Link2, List, Mail, MessageSquare, Pencil, Phone, Plus,
  Search, Star, Trash2, User, Users, X,
} from "lucide-react"

export type Supplier = {
  id: string; party_id?: string | null; name: string; contact_name: string | null; email: string | null; phone: string | null; currency: string; status: string
  category: string | null
  active_listings: number; listings_updated_at: string | null
  crm_people_count?: number; crm_customer_count?: number; open_tasks_count?: number
  active_link: { id: string; expires_at: string; last_used_at: string | null; created_at: string } | null
}
type Person = { id: string; name: string; email: string | null; phone: string | null; job_title: string | null; is_primary: boolean }
type Cust = { id: string; name: string; email: string | null; phone: string | null }
type Activity = { id: string; type: string; body: string; actor_name: string | null; created_at: string }
type Task = { id: string; title: string; due_at: string | null; done: boolean; done_at: string | null; assignee_name: string | null }
type Crm = { people: Person[]; customers: Cust[]; activity: Activity[]; tasks: Task[] }

export const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—")
const fmtWhen = (d: string) => new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
export const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toUpperCase() || "?"

export async function call(path: string, method: string, body?: unknown) {
  const r = await fetch(`/api/supplier-portal/${path}`, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : JSON.stringify(body ?? {}) })
  const d = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(d.error ?? "That didn't work. Try again.")
  return d
}

export function Modal({ title, onClose, children, footer, wide, tabs }: { title: string; onClose: () => void; children: React.ReactNode; footer: React.ReactNode; wide?: boolean; tabs?: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])
  return (
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className={`g-modal sup-modal${wide ? " is-wide" : ""}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header sup-modal-head">
          <div className="g-modal-title">{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        {tabs}
        <div className={`g-modal-body sup-modal-body${tabs ? " is-tabbed" : ""}`}>{children}</div>
        <div className="g-modal-footer sup-modal-foot">{footer}</div>
      </div>
    </div>
  )
}

/** A small "1 / 3 ‹ ›" pager for lists inside the popup. */
function usePaged<T>(items: T[], per: number) {
  const [page, setPage] = useState(0)
  const pages = Math.max(1, Math.ceil(items.length / per))
  const pg = Math.min(page, pages - 1)
  const pager = pages > 1 ? (
    <div className="sup-mini-pager">
      <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous page"><ChevronLeft size={14} /></button>
      <span>{pg + 1} / {pages}</span>
      <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next page"><ChevronRight size={14} /></button>
    </div>
  ) : null
  return { rows: items.slice(pg * per, pg * per + per), pager, reset: () => setPage(0) }
}

/** Debounced search against a supplier CRM lookup. */
export function useLookup<T>(path: string | null) {
  const [q, setQ] = useState("")
  const [rows, setRows] = useState<T[]>([])
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!path) return
    let live = true
    const t = setTimeout(() => {
      if (!live) return
      setBusy(true)
      call(`${path}?q=${encodeURIComponent(q.trim())}`, "GET")
        .then(d => { if (live) setRows(d as T[]) })
        .catch(() => { if (live) setRows([]) })
        .finally(() => { if (live) setBusy(false) })
    }, 250)
    return () => { live = false; clearTimeout(t) }
  }, [path, q])
  return { q, setQ, rows, busy }
}

type Tab = "overview" | "people" | "crm" | "link"

export function SupplierPopup({ s, onClose, onDone, onShowList }: { s: Supplier; onClose: () => void; onDone: (t: string) => void; onShowList: () => void }) {
  const [tab, setTab] = useState<Tab>("overview")
  const [crm, setCrm] = useState<Crm | null>(null)
  const [crmError, setCrmError] = useState("")
  const [reloadTick, setReloadTick] = useState(0)

  const load = useCallback(() => {
    setCrmError("")
    setReloadTick(n => n + 1)
  }, [])

  useEffect(() => {
    let live = true
    call(`suppliers/${s.id}/crm`, "GET")
      .then(d => { if (live) { setCrm(d as Crm); setCrmError("") } })
      .catch(e => { if (live) setCrmError((e as Error).message) })
    return () => { live = false }
  }, [s.id, reloadTick])

  const openTasks = crm?.tasks.filter(t => !t.done).length ?? 0
  const tabs: { v: Tab; l: string; n?: number; icon: React.ReactNode }[] = [
    { v: "overview", l: "Overview", icon: <Building2 size={14} /> },
    { v: "people", l: "People", n: crm?.people.length, icon: <Users size={14} /> },
    { v: "crm", l: "Notes & tasks", n: openTasks || undefined, icon: <MessageSquare size={14} /> },
    { v: "link", l: "Link", icon: <Link2 size={14} /> },
  ]

  return (
    <Modal title={s.name} onClose={onClose} wide
      tabs={
        <div className="sup-ptabs" role="tablist" aria-label={`${s.name} sections`}>
          {tabs.map(t => (
            <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => setTab(t.v)}>
              {t.icon}<span>{t.l}</span>{t.n ? <span className="sup-count">{t.n}</span> : null}
            </button>
          ))}
        </div>
      }
      footer={<>
        {s.status === "active" && <DeleteRecordButton endpoint={`/api/suppliers/${s.id}`} label="Deactivate" confirmText={`Deactivate ${s.name}? Bills and history are kept.`} onDone={onClose} />}
        <span className="sup-spacer" />
        <Link href={`/dashboard/suppliers/${s.id}/edit`} className="g-btn g-btn-outline g-btn-sm"><Pencil size={14} /> Edit</Link>
        <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={onShowList}><List size={14} /> Price list ({s.active_listings})</button>
      </>}>
      {crmError && tab !== "link" && tab !== "overview"
        ? <div className="sup-pane-empty"><span>{crmError}</span><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={load}>Try again</button></div>
        : tab === "overview" ? <Overview s={s} crm={crm} onDone={onDone} reload={load} />
        : tab === "people" ? (crm ? <People s={s} people={crm.people} reload={load} onDone={onDone} /> : <div className="sup-pane-empty">Loading…</div>)
        : tab === "crm" ? (crm ? <Timeline s={s} crm={crm} reload={load} /> : <div className="sup-pane-empty">Loading…</div>)
        : <PriceLink s={s} onDone={onDone} />}
    </Modal>
  )
}

function Overview({ s, crm, onDone, reload }: { s: Supplier; crm: Crm | null; onDone: (t: string) => void; reload: () => void }) {
  const [category, setCategory] = useState(s.category ?? "")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [linking, setLinking] = useState(false)
  const [busy, setBusy] = useState("")
  const look = useLookup<Cust>(linking ? `suppliers/${s.id}/crm/customers` : null)
  const primary = crm?.people.find(p => p.is_primary)

  async function saveCategory(v: string) {
    const prev = category
    setCategory(v); setSaving(true); setError("")
    try { await call(`suppliers/${s.id}/category`, "PATCH", { category: v }); onDone(`${s.name} is now under ${SUPPLIER_CATEGORIES.find(c => c.value === v)?.label ?? v}.`) }
    catch (e) { setCategory(prev); setError((e as Error).message) } finally { setSaving(false) }
  }
  async function same(customer: Cust, remove: boolean) {
    setBusy(customer.id); setError("")
    try {
      await call(`suppliers/${s.id}/same-as${remove ? "/remove" : ""}`, "POST", { customer_id: customer.id })
      setLinking(false); reload()
    } catch (e) { setError((e as Error).message) } finally { setBusy("") }
  }

  return (
    <div className="sup-pane">
      <div className="sup-hero">
        <span className="sup-avatar is-lg" aria-hidden="true">{initials(s.name)}</span>
        <div className="sup-two">
          <strong>{s.name}</strong>
          <small>Prices in {s.currency} · {s.status === "active" ? "Active" : s.status}</small>
        </div>
        <label className="sup-cat-pick">
          <span className="sr-only">Category</span>
          <select className="g-select" value={category} onChange={e => void saveCategory(e.target.value)} disabled={saving} aria-label="Category">
            {!category && <option value="">Choose a category…</option>}
            {category && !SUPPLIER_CATEGORIES.some(c => c.value === category) && <option value={category}>{category}</option>}
            {SUPPLIER_CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
          </select>
        </label>
      </div>
      <dl className="sup-facts">
        <div><dt><User size={12} aria-hidden="true" /> Main contact</dt><dd>{primary?.name ?? s.contact_name ?? "—"}</dd></div>
        <div><dt><Phone size={12} aria-hidden="true" /> Phone</dt><dd>{(primary?.phone ?? s.phone) ? <a href={`tel:${primary?.phone ?? s.phone}`}>{primary?.phone ?? s.phone}</a> : "—"}</dd></div>
        <div><dt><Mail size={12} aria-hidden="true" /> Email</dt><dd>{(primary?.email ?? s.email) ? <a href={`mailto:${primary?.email ?? s.email}`}>{primary?.email ?? s.email}</a> : "—"}</dd></div>
        <div><dt>Listings · last change</dt><dd>{s.active_listings} · {fmtDate(s.listings_updated_at)}</dd></div>
      </dl>

      <div className="sup-block">
        <div className="sup-block-head">
          <span><Building2 size={14} aria-hidden="true" /> Also a customer</span>
          {!linking && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setLinking(true)}><Plus size={13} /> Link a customer</button>}
        </div>
        {!crm ? <p className="sup-muted">Loading…</p>
          : crm.customers.length === 0 && !linking ? <p className="sup-muted">Not linked. If this supplier also buys from you, link their customer record so both show they&apos;re the same company.</p>
          : crm.customers.map(c => (
            <div key={c.id} className="sup-line">
              <span className="sup-two">
                <Link href={`/dashboard/customers/${c.id}`} className="sup-cust-link">
                  <strong>{c.name}</strong>
                </Link>
                <small>{[c.phone, c.email].filter(Boolean).join(" · ") || "Customer"}</small>
              </span>
              <button type="button" className="sup-icon" onClick={() => void same(c, true)} disabled={!!busy} aria-label={`Unlink ${c.name}`} title="Unlink"><X size={14} /></button>
            </div>
          ))}
        {linking && (
          <div className="sup-picker">
            <label className="sup-search sup-search-sm">
              <Search size={14} aria-hidden="true" />
              <input value={look.q} onChange={e => look.setQ(e.target.value)} placeholder="Search customers" aria-label="Search customers" autoFocus />
              <button type="button" onClick={() => setLinking(false)} aria-label="Cancel linking"><X size={13} /></button>
            </label>
            <div className="sup-picks">
              {look.rows.filter(c => !crm?.customers.some(x => x.id === c.id)).slice(0, 4).map(c => (
                <button key={c.id} type="button" className="sup-pick" onClick={() => void same(c, false)} disabled={!!busy}>
                  <span className="sup-two"><strong>{c.name}</strong><small>{[c.phone, c.email].filter(Boolean).join(" · ") || "Customer"}</small></span>
                  <span className="sup-pick-act">{busy === c.id ? "Linking…" : "Same company"}</span>
                </button>
              ))}
              {!look.busy && look.rows.length === 0 && <p className="sup-muted">No customers match.</p>}
            </div>
          </div>
        )}
      </div>
      {error && <p className="sup-error" role="alert">{error}</p>}
    </div>
  )
}

function People({ s, people, reload, onDone }: { s: Supplier; people: Person[]; reload: () => void; onDone: (t: string) => void }) {
  const [mode, setMode] = useState<"list" | "find" | "new">("list")
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [removing, setRemoving] = useState<string | null>(null)
  const paged = usePaged(people, 4)
  const look = useLookup<Person & { company: string | null }>(mode === "find" ? `suppliers/${s.id}/crm/contacts` : null)

  async function attach(id: string, name: string) {
    setBusy(id); setError("")
    try { await call(`suppliers/${s.id}/people`, "POST", { contact_id: id }); setMode("list"); reload(); onDone(`${name} added to ${s.name}.`) }
    catch (e) { setError((e as Error).message) } finally { setBusy("") }
  }
  async function create(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget)
    setBusy("new"); setError("")
    try {
      await call(`suppliers/${s.id}/people`, "POST", { first_name: f.get("first_name"), last_name: f.get("last_name"), job_title: f.get("job_title"), phone: f.get("phone"), email: f.get("email") })
      setMode("list"); reload(); onDone(`${f.get("first_name")} is now in CRM as one of ${s.name}'s people.`)
    } catch (err) { setError((err as Error).message) } finally { setBusy("") }
  }
  async function remove(p: Person) {
    setBusy(p.id); setError("")
    try { await call(`suppliers/${s.id}/people/${p.id}/remove`, "POST"); setRemoving(null); reload() }
    catch (e) { setError((e as Error).message) } finally { setBusy("") }
  }

  if (mode !== "list") return (
    <div className="sup-pane">
      <div className="sup-pane-head">
        <div className="sup-seg sup-seg-sm" role="radiogroup" aria-label="Add a person">
          <button type="button" role="radio" aria-checked={mode === "find"} className={mode === "find" ? "is-on" : ""} onClick={() => { setMode("find"); setError("") }}>Find in CRM</button>
          <button type="button" role="radio" aria-checked={mode === "new"} className={mode === "new" ? "is-on" : ""} onClick={() => { setMode("new"); setError("") }}>New person</button>
        </div>
        <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => { setMode("list"); setError("") }}>Back</button>
      </div>
      {mode === "find" ? (
        <>
          <label className="sup-search sup-search-sm">
            <Search size={14} aria-hidden="true" />
            <input value={look.q} onChange={e => look.setQ(e.target.value)} placeholder="Search name, email, phone or company" aria-label="Search CRM contacts" autoFocus />
          </label>
          <div className="sup-picks">
            {look.rows.slice(0, 5).map(c => (
              <button key={c.id} type="button" className="sup-pick" onClick={() => void attach(c.id, c.name)} disabled={!!busy}>
                <span className="sup-two"><strong>{c.name}</strong><small>{[c.job_title, c.company, c.phone || c.email].filter(Boolean).join(" · ") || "CRM contact"}</small></span>
                <span className="sup-pick-act">{busy === c.id ? "Adding…" : "Add"}</span>
              </button>
            ))}
            {!look.busy && look.rows.length === 0 && <p className="sup-muted">No CRM contacts match. Use &ldquo;New person&rdquo; to add them.</p>}
          </div>
        </>
      ) : (
        <form className="sup-form" onSubmit={create}>
          <label className="g-form-group sup-field"><span className="g-label">First name</span><input name="first_name" className="g-input" required autoFocus /></label>
          <label className="g-form-group sup-field"><span className="g-label">Last name</span><input name="last_name" className="g-input" /></label>
          <label className="g-form-group sup-field sup-span"><span className="g-label">Role at {s.name}</span><input name="job_title" className="g-input" placeholder="e.g. Sales rep, Accounts" /></label>
          <label className="g-form-group sup-field"><span className="g-label">Phone</span><input name="phone" type="tel" className="g-input" /></label>
          <label className="g-form-group sup-field"><span className="g-label">Email</span><input name="email" type="email" className="g-input" /></label>
          <div className="sup-span sup-form-acts"><button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={!!busy}><Plus size={14} /> {busy === "new" ? "Adding…" : "Add to CRM"}</button></div>
        </form>
      )}
      {error && <p className="sup-error" role="alert">{error}</p>}
    </div>
  )

  return (
    <div className="sup-pane">
      <div className="sup-pane-head">
        <span className="sup-muted">CRM contacts who work at {s.name}.</span>
        <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setMode("find")}><Plus size={13} /> Add person</button>
      </div>
      {people.length === 0 ? (
        <div className="sup-pane-empty"><Users size={24} aria-hidden="true" /><span>No people yet. Add their sales rep or accounts contact.</span></div>
      ) : (
        <div className="sup-lines">
          {paged.rows.map(p => (
            <div key={p.id} className="sup-line">
              <span className="sup-avatar" aria-hidden="true">{initials(p.name)}</span>
              <span className="sup-two">
                <strong>{p.name}{p.is_primary && <Star size={11} className="sup-star" aria-label="Main contact" />}</strong>
                <small>{[p.job_title, p.phone, p.email].filter(Boolean).join(" · ") || "No details"}</small>
              </span>
              {removing === p.id ? (
                <span className="sup-inline-confirm">
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setRemoving(null)}>Keep</button>
                  <button type="button" className="g-btn g-btn-danger g-btn-sm" onClick={() => void remove(p)} disabled={!!busy}>{busy === p.id ? "Removing…" : "Remove"}</button>
                </span>
              ) : (
                <span className="sup-line-acts">
                  {p.phone && <a className="sup-icon" href={`tel:${p.phone}`} aria-label={`Call ${p.name}`} title="Call"><Phone size={14} /></a>}
                  {p.email && <a className="sup-icon" href={`mailto:${p.email}`} aria-label={`Email ${p.name}`} title="Email"><Mail size={14} /></a>}
                  <button type="button" className="sup-icon is-danger" onClick={() => setRemoving(p.id)} aria-label={`Remove ${p.name} from ${s.name}`} title="Remove from this supplier (stays in CRM)"><Trash2 size={14} /></button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="sup-pane-foot"><span className="sup-muted">Removing someone keeps them in CRM.</span>{paged.pager}</div>
      {error && <p className="sup-error" role="alert">{error}</p>}
    </div>
  )
}

const KINDS = [
  { v: "note", l: "Note" }, { v: "call", l: "Call" }, { v: "email", l: "Email" }, { v: "meeting", l: "Meeting" }, { v: "task", l: "Task" },
] as const
const ACT_LABEL: Record<string, string> = { note: "Note", call: "Call", email: "Email", meeting: "Meeting", task_added: "Task", task_done: "Done" }

function Timeline({ s, crm, reload }: { s: Supplier; crm: Crm; reload: () => void }) {
  const [view, setView] = useState<"tasks" | "timeline">(crm.tasks.some(t => !t.done) ? "tasks" : "timeline")
  const [kind, setKind] = useState<(typeof KINDS)[number]["v"]>("note")
  const [body, setBody] = useState("")
  const [due, setDue] = useState("")
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [nowMs] = useState(() => Date.now())
  const tasks = usePaged(crm.tasks, 4)
  const acts = usePaged(crm.activity, 4)

  async function save() {
    if (!body.trim()) { setError(kind === "task" ? "Say what needs doing." : "Write something first."); return }
    setBusy("save"); setError("")
    try {
      if (kind === "task") { await call(`suppliers/${s.id}/tasks`, "POST", { title: body.trim(), due_at: due || null }); setView("tasks"); tasks.reset() }
      else { await call(`suppliers/${s.id}/notes`, "POST", { type: kind, body: body.trim() }); setView("timeline"); acts.reset() }
      setBody(""); setDue(""); reload()
    } catch (e) { setError((e as Error).message) } finally { setBusy("") }
  }
  async function toggle(t: Task) {
    setBusy(t.id); setError("")
    try { await call(`suppliers/${s.id}/tasks/${t.id}`, "PATCH", { done: !t.done }); reload() }
    catch (e) { setError((e as Error).message) } finally { setBusy("") }
  }

  return (
    <div className="sup-pane">
      <div className="sup-compose">
        <div className="sup-seg sup-seg-sm" role="radiogroup" aria-label="What to add">
          {KINDS.map(k => <button key={k.v} type="button" role="radio" aria-checked={kind === k.v} className={kind === k.v ? "is-on" : ""} onClick={() => setKind(k.v)}>{k.l}</button>)}
        </div>
        <div className="sup-compose-row">
          <input className="g-input" value={body} onChange={e => setBody(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); void save() } }}
            placeholder={kind === "task" ? "e.g. Chase the new price list" : kind === "call" ? "What was said on the call?" : "Write a note"} aria-label={kind === "task" ? "Task" : "Note"} />
          {kind === "task" && <input className="g-input sup-due" type="date" value={due} onChange={e => setDue(e.target.value)} aria-label="Due date" />}
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => void save()} disabled={!!busy}>{busy === "save" ? "Saving…" : "Save"}</button>
        </div>
      </div>
      {error && <p className="sup-error" role="alert">{error}</p>}
      <div className="sup-pane-head">
        <div className="sup-seg sup-seg-sm" role="tablist" aria-label="Show">
          <button type="button" role="tab" aria-selected={view === "tasks"} className={view === "tasks" ? "is-on" : ""} onClick={() => setView("tasks")}>Tasks<span className="sup-count">{crm.tasks.filter(t => !t.done).length}</span></button>
          <button type="button" role="tab" aria-selected={view === "timeline"} className={view === "timeline" ? "is-on" : ""} onClick={() => setView("timeline")}>Timeline</button>
        </div>
        {view === "tasks" ? tasks.pager : acts.pager}
      </div>
      {view === "tasks" ? (
        crm.tasks.length === 0 ? <div className="sup-pane-empty is-sm">No follow-ups yet.</div> : (
          <div className="sup-lines">
            {tasks.rows.map(t => {
              const late = !t.done && t.due_at && new Date(t.due_at).getTime() < nowMs
              return (
                <div key={t.id} className={`sup-line${t.done ? " is-done" : ""}`}>
                  <button type="button" className={`sup-check${t.done ? " is-on" : ""}`} onClick={() => void toggle(t)} disabled={!!busy} aria-pressed={t.done} aria-label={t.done ? `Mark "${t.title}" not done` : `Mark "${t.title}" done`}>{t.done && <Check size={12} />}</button>
                  <span className="sup-two"><strong>{t.title}</strong>
                    <small>{t.done ? `Done ${fmtDate(t.done_at)}` : t.due_at ? `Due ${fmtDate(t.due_at)}` : "No due date"}{t.assignee_name ? ` · ${t.assignee_name}` : ""}</small></span>
                  {late && <span className="g-badge g-badge-red">Overdue</span>}
                </div>
              )
            })}
          </div>
        )
      ) : (
        crm.activity.length === 0 ? <div className="sup-pane-empty is-sm">Nothing logged yet.</div> : (
          <ol className="sup-timeline">
            {acts.rows.map(a => (
              <li key={a.id}>
                <span className="sup-chip">{ACT_LABEL[a.type] ?? a.type}</span>
                <span className="sup-two"><strong className="is-wrap">{a.body}</strong><small>{fmtWhen(a.created_at)}{a.actor_name ? ` · ${a.actor_name}` : ""}</small></span>
              </li>
            ))}
          </ol>
        )
      )}
    </div>
  )
}

function PriceLink({ s, onDone }: { s: Supplier; onDone: (t: string) => void }) {
  const [url, setUrl] = useState("")
  const [confirm, setConfirm] = useState<"" | "issue" | "revoke">("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [copied, setCopied] = useState(false)
  const link = s.active_link

  async function issue() {
    setBusy(true); setError("")
    try { const d = await call(`suppliers/${s.id}/link`, "POST", { days: 30 }); setUrl(window.location.origin + d.path); onDone(`New link made for ${s.name}.`) }
    catch (e) { setError((e as Error).message) } finally { setBusy(false); setConfirm("") }
  }
  async function revoke() {
    setBusy(true); setError("")
    try { await call(`suppliers/${s.id}/link/revoke`, "POST"); setUrl(""); onDone(`${s.name}'s link no longer works.`) }
    catch (e) { setError((e as Error).message) } finally { setBusy(false); setConfirm("") }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* the field stays selectable */ }
  }

  return (
    <div className="sup-pane">
      <div className="sup-block">
        <div className="sup-block-head">
          <span><Link2 size={14} aria-hidden="true" /> Price-list link</span>
          {link ? <span className="g-badge g-badge-green">Active</span> : <span className="g-badge g-badge-gray">None</span>}
        </div>
        <p className="sup-muted">
          {link ? <>Valid until {fmtDate(link.expires_at)} · {link.last_used_at ? `last opened ${fmtDate(link.last_used_at)}` : "not opened yet"}</>
            : "Make a private link and send it to the supplier. They keep their own prices and stock up to date, without an account."}
        </p>
        {url && (
          <div className="sup-url">
            <input readOnly value={url} aria-label={`Link for ${s.name}`} className="g-input g-mono" onFocus={e => e.currentTarget.select()} />
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={copy}><Copy size={13} /> {copied ? "Copied" : "Copy"}</button>
            <small className="sup-muted">Send this to {s.name}. It&apos;s shown only once and works for 30 days.</small>
          </div>
        )}
        {confirm ? (
          <div className="sup-confirm">
            <span>{confirm === "issue" ? (link ? "The current link will stop working. Make a new one?" : "Make a 30-day link?") : "The supplier won't be able to edit their list any more. Withdraw the link?"}</span>
            <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirm("")} disabled={busy}>Cancel</button>
            <button type="button" className={`g-btn g-btn-sm ${confirm === "revoke" ? "g-btn-danger" : "g-btn-primary"}`} disabled={busy} onClick={confirm === "issue" ? issue : revoke}>{busy ? "Working…" : "Confirm"}</button>
          </div>
        ) : (
          <div className="sup-link-acts">
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setConfirm("issue")}><Link2 size={13} /> {link ? "Replace link" : "Make link"}</button>
            {link && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setConfirm("revoke")}><Ban size={13} /> Withdraw</button>}
          </div>
        )}
        {error && <p className="sup-error" role="alert">{error}</p>}
      </div>
    </div>
  )
}
