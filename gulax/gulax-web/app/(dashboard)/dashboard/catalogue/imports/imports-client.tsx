"use client"

/**
 * Catalogue imports as one card with three tabs: From a file · US models · History.
 * A file goes File → Columns → Check → Done. Checking stores the rows but writes
 * nothing to the catalogue; applying does, and can be undone from History.
 */

import { useCallback, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, CheckCircle2, CircleAlert, Download, FileSpreadsheet, Globe, History, Loader2, Trash2, Undo2, Upload, X } from "lucide-react"
import { Header } from "@/components/layout/header"
import { Pager, pageOf, useBox } from "../_ui"
import { ConfirmDialog, send } from "../catalogue-dialogs"
import { CAT_FIELDS, CAT_HELP, CAT_LABEL, CAT_NEEDS, matchHeadings, plainError, templateCsv, toCsv, type CatKind } from "./import-fields"
import "../catalogue.css"
import "../parts/[id]/part.css"
import "@/components/import/import-dialog.css"
import "../sub-pages.css"

export type Imp = {
  id: string; kind: string; source_name: string; territory: string; status: string; rows_total: number; rows_inserted: number; rows_updated: number
  rows_unchanged: number; rows_rejected: number; created_at: string; applied_at: string | null; rolled_back_at: string | null; license_terms: string
}
type Sheet = { name: string; headers: string[]; rows: string[][]; total: number; truncated: boolean }
type Check = { id: string; kind: string; source: string; add: number; change: number; same: number; bad: number; errors: { row: number; errors: string[] }[]; sample: Record<string, unknown>[]; note?: string }
type Done = { id: string; kind: string; added: number; changed: number }
type Tab = "file" | "us" | "history"

const STEPS = ["File", "Columns", "Check", "Done"]
const KIND_WORD: Record<string, string> = { parts: "parts", models: "models", fitment: "fitment rows", images: "photos" }
const STATUS: Record<string, { l: string; c: string }> = {
  preview: { l: "Not applied", c: "is-upd" }, completed: { l: "Applied", c: "is-new" }, rolled_back: { l: "Undone", c: "is-same" }, failed: { l: "Failed", c: "is-err" },
}
const n = (v: number) => v.toLocaleString("en-GB")
const when = (s: string) => new Date(s).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Dar_es_Salaam" })
const t = (v: unknown) => (v === null || v === undefined || v === "" ? "" : String(v))

/** One staged row in two lines. */
function describe(kind: string, r: Record<string, unknown>): [string, string] {
  const span = (a: unknown, b: unknown) => (a ? `${t(a)}–${t(b) || "now"}` : "")
  const join = (...x: string[]) => x.filter(Boolean).join(" · ")
  if (kind === "models") return [join(`${t(r.make)} ${t(r.model)}`), join(t(r.generation), span(r.prod_year_from, r.prod_year_to), t(r.engine_code), t(r.market))]
  if (kind === "parts") return [t(r.name), join(t(r.oem_pn), t(r.brand), Number(r.list_price) > 0 ? `${t(r.currency)} ${n(Number(r.list_price))}` : "No price")]
  return [`${t(r.part_ref)} ${r.fits === false ? "does not fit" : "fits"} ${t(r.make)} ${t(r.model)}`, join(span(r.year_from, r.year_to), t(r.engine_code), t(r.evidence))]
}

export function ImportsClient({ imports, canManage }: { imports: Imp[]; canManage: boolean }) {
  const router = useRouter()
  const box = useBox()
  const [tab, setTab] = useState<Tab>("file")
  const [step, setStep] = useState(0)
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState("")
  const [error, setError] = useState("")
  const [drag, setDrag] = useState(false)

  const [kind, setKind] = useState<CatKind>("parts")
  const [fileName, setFileName] = useState("")
  const [sheets, setSheets] = useState<Sheet[]>([])
  const [sheetNo, setSheetNo] = useState(0)
  const [map, setMap] = useState<string[]>([])
  const [src, setSrc] = useState({ name: "", license: "", territory: "Tanzania", source_url: "", effective_date: "", market: "Tanzania" })
  const [us, setUs] = useState(() => { const y = new Date().getFullYear(); return { makes: "Toyota, Nissan, Isuzu", from: String(y - 10), to: String(y) } })
  const [check, setCheck] = useState<Check | null>(null)
  const [view, setView] = useState<"rows" | "problems">("rows")
  const [done, setDone] = useState<Done | null>(null)
  const [popup, setPopup] = useState<{ kind: "undo" | "discard"; id: string; name: string } | null>(null)
  const [toast, setToast] = useState("")
  const close = useCallback(() => setPopup(null), [])

  const sheet = sheets[sheetNo]
  const show = (v: Tab) => { setTab(v); setPage(0); setError("") }
  const to = (s: number) => { setStep(s); setPage(0); setError("") }
  const pickSheet = (list: Sheet[], i: number, k: CatKind) => { setSheetNo(i); setMap(matchHeadings(k, list[i]?.headers ?? [])) }
  const reset = () => { setFileName(""); setSheets([]); setMap([]); setCheck(null); setDone(null); to(0) }

  const call = async (path: string, init?: RequestInit) => {
    const r = await fetch(path, init).catch(() => null)
    if (!r) { setError("Couldn't reach Gulax. Check your connection and try again."); return null }
    const d = await r.json().catch(() => ({}))
    if (r.ok) return d
    const first = d.details?.[0]?.message
    setError(first ? `${d.error}: ${first}` : d.error ?? "That didn't work. Try again.")
    return null
  }
  const post = (path: string, body: unknown = {}) => call(`/api/catalog/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })

  const readFile = async (f?: File | null) => {
    if (!f || !canManage) return
    setBusy("read"); setError("")
    const body = new FormData(); body.append("file", f)
    const d = await call("/api/catalog/parse", { method: "POST", body })
    setBusy("")
    if (!d) return
    if (!d.sheets[0]?.rows.length) return setError("That file has headings but no rows under them.")
    setFileName(f.name); setSheets(d.sheets); pickSheet(d.sheets, 0, kind)
    if (!src.name) setSrc(s => ({ ...s, name: f.name.replace(/\.[^.]+$/, "") }))
  }

  const opened = (d: Record<string, unknown> & { errors?: Check["errors"]; sample?: Check["sample"] }, source: string, note?: string) => {
    const c: Check = {
      id: String(d.batch_id), kind: String(d.kind), source, add: Number(d.will_insert), change: Number(d.will_update), same: Number(d.unchanged), bad: Number(d.rejected),
      errors: d.errors ?? [], sample: d.sample ?? [], note,
    }
    setCheck(c); setDone(null); setView(c.sample.length ? "rows" : "problems"); setTab("file"); to(2); router.refresh()
  }

  const checkFile = async () => {
    if (!sheet) return
    const cols = map.map((key, i) => ({ key, i })).filter(c => c.key)
    setBusy("check"); setError("")
    const d = await post("imports/preview", {
      kind, csv: toCsv([cols.map(c => c.key), ...sheet.rows.map(r => cols.map(c => r[c.i] ?? ""))]), mapping: {}, default_market: kind === "models" && src.market.trim() ? src.market.trim() : undefined,
      source: {
        name: src.name.trim(), license: src.license.trim(), territory: src.territory.trim(),
        ...(src.source_url.trim() ? { source_url: src.source_url.trim() } : {}), ...(src.effective_date ? { effective_date: src.effective_date } : {}),
      },
    })
    // Checking again replaces the last unapplied check, so History doesn't fill with abandoned ones.
    if (d && check && !done) await send(`imports/${check.id}`, "DELETE")
    setBusy("")
    if (d) opened(d, src.name.trim())
  }

  const checkUs = async () => {
    const makes = us.makes.split(",").map(s => s.trim()).filter(Boolean)
    if (!makes.length || makes.length > 10) return setError("Give between 1 and 10 makes, with a comma between each.")
    if (!/^\d{4}$/.test(us.from) || !/^\d{4}$/.test(us.to)) return setError("Give both years as four digits.")
    setBusy("us"); setError("")
    const d = await post("sources/vpic/preview", { makes, year_from: Number(us.from), year_to: Number(us.to) })
    setBusy("")
    if (d) opened(d, "NHTSA vPIC", d.failed_requests ? `${d.failed_requests} of ${d.requests} lookups failed, so some models may be missing.` : undefined)
  }

  const resume = async (i: Imp) => {
    setBusy(i.id); setError("")
    const d = await call(`/api/catalog/imports/${i.id}`)
    setBusy("")
    if (!d) return
    opened({
      batch_id: i.id, kind: i.kind, will_insert: i.rows_inserted, will_update: i.rows_updated, unchanged: i.rows_unchanged, rejected: i.rows_rejected,
      errors: (d.row_errors ?? []).slice(0, 100), sample: (d.sample ?? []).map((s: { row: number; value: Record<string, unknown> }) => ({ row: s.row, ...s.value })),
    }, i.source_name)
  }

  const apply = async () => {
    if (!check) return
    setBusy("apply"); setError("")
    const d = await post(`imports/${check.id}/apply`)
    setBusy("")
    if (!d) return
    setDone({ id: check.id, kind: check.kind, added: d.inserted, changed: d.updated }); to(3); router.refresh()
  }

  const saveTemplate = () => {
    const url = URL.createObjectURL(new Blob([templateCsv(kind)], { type: "text/csv;charset=utf-8" }))
    const a = Object.assign(document.createElement("a"), { href: url, download: `gulax-catalogue-${kind}-template.csv` })
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  const missing = CAT_NEEDS[kind].filter(k => !map.includes(k)).map(k => CAT_FIELDS[kind].find(f => f[0] === k)![1])
  const needSrc = src.name.trim().length < 2 ? "Name the source." : src.license.trim().length < 3 ? "Say what you're allowed to do with the data." : src.territory.trim().length < 2 ? "Say which territory it covers." : ""
  const per = Math.floor((box.h + 4) / 52)
  const colPage = pageOf(sheet?.headers.map((h, i) => ({ h, i })) ?? [], per, page)
  const checkPage = pageOf<{ row: number; a: string; b: string; bad?: boolean }>(
    !check ? [] : view === "problems"
      ? check.errors.map(e => ({ row: e.row, a: `Row ${e.row}`, b: e.errors.map(plainError).join(". "), bad: true }))
      : check.sample.map(r => { const [a, b] = describe(check.kind, r); return { row: Number(r.row), a, b } }), per, page)
  const hist = pageOf(imports, Math.floor((box.h + 4) / 60), page)
  const set = (k: keyof typeof src) => (e: React.ChangeEvent<HTMLInputElement>) => setSrc(s => ({ ...s, [k]: e.target.value }))
  const changes = check ? check.add + check.change : 0

  return (
    <>
      <Header title="Catalogue imports" />
      <main className="g-main cpd-main">
        <section className="g-card cpd" aria-label="Catalogue imports">
          <div className="csp-bar">
            <Link href="/dashboard/catalogue" className="cpd-back" aria-label="Back to the catalogue"><ArrowLeft size={17} /></Link>
            <div className="cpd-tabs" role="tablist" aria-label="Imports">
              <button type="button" role="tab" aria-selected={tab === "file"} className={tab === "file" ? "is-on" : ""} onClick={() => show("file")}>From a file</button>
              <button type="button" role="tab" aria-selected={tab === "us"} className={tab === "us" ? "is-on" : ""} onClick={() => show("us")}>US models</button>
              <button type="button" role="tab" aria-selected={tab === "history"} className={tab === "history" ? "is-on" : ""} onClick={() => show("history")}>History<span className="cpd-count">{imports.length}</span></button>
            </div>
          </div>

          {tab === "file" && <ol className="imx-steps csp-steps">{STEPS.map((s, i) => <li key={s} className={i === step ? "is-on" : i < step ? "is-done" : ""} aria-current={i === step ? "step" : undefined}><span>{i + 1}</span>{s}</li>)}</ol>}

          <div className="csp-stage" role="tabpanel">
            {error && <div className="imx-error" role="alert"><CircleAlert size={15} aria-hidden="true" /> {error}</div>}

            {tab === "file" && step === 0 && (
              <div className="csp-file">
                <div className="csp-left">
                  <div className="ctl-seg" role="group" aria-label="What the file holds">
                    {(["parts", "models", "fitment"] as const).map(k => <button key={k} type="button" aria-pressed={kind === k} className={kind === k ? "is-on" : ""} onClick={() => { setKind(k); if (sheet) setMap(matchHeadings(k, sheet.headers)) }}>{CAT_LABEL[k]}</button>)}
                  </div>
                  <label className={`imx-drop${drag ? " is-drag" : ""}`} onDragOver={e => { e.preventDefault(); setDrag(true) }} onDragLeave={() => setDrag(false)} onDrop={e => { e.preventDefault(); setDrag(false); readFile(e.dataTransfer.files[0]) }}>
                    <span className="imx-drop-ic" aria-hidden="true">{busy === "read" ? <Loader2 size={28} className="imx-spin" /> : <FileSpreadsheet size={28} />}</span>
                    <strong>{busy === "read" ? "Reading…" : fileName || "Drop a file here, or choose one"}</strong>
                    <span>{sheet ? `${n(sheet.total)} rows. Choose again to replace it.` : "Excel (.xlsx) or CSV, up to 20,000 rows"}</span>
                    <input type="file" className="ctl-sr" accept=".xlsx,.xlsm,.csv,.tsv,.txt" disabled={!canManage || !!busy} onChange={e => { readFile(e.target.files?.[0]); e.target.value = "" }} />
                  </label>
                  <p className="csp-hint">{CAT_HELP[kind]}</p>
                  <div><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={saveTemplate}><Download size={14} /> {CAT_LABEL[kind]} template</button></div>
                </div>
                <div className="ctl-fields csp-form">
                  <label className="ctl-f csp-full"><span className="g-label">Source name</span><input className="g-input" maxLength={200} value={src.name} onChange={set("name")} placeholder="CFAO Motors price list, Dec 2026" /></label>
                  <label className="ctl-f csp-full"><span className="g-label">What you&apos;re allowed to do with it</span><input className="g-input" maxLength={1000} value={src.license} onChange={set("license")} placeholder="Supplier permits use for our own quotes" /></label>
                  <label className="ctl-f"><span className="g-label">Territory</span><input className="g-input" maxLength={200} value={src.territory} onChange={set("territory")} /></label>
                  <label className="ctl-f"><span className="g-label">Valid from</span><input className="g-input" type="date" value={src.effective_date} onChange={set("effective_date")} /></label>
                  <label className={`ctl-f${kind === "models" ? "" : " csp-full"}`}><span className="g-label">Link (optional)</span><input className="g-input" type="url" maxLength={2000} value={src.source_url} onChange={set("source_url")} placeholder="https://" /></label>
                  {kind === "models" && <label className="ctl-f"><span className="g-label">Market, if the file has none</span><input className="g-input" maxLength={120} value={src.market} onChange={set("market")} /></label>}
                  <p className="csp-hint csp-full">Use the same source name each time you import this supplier&apos;s file. Then only what changed is updated.</p>
                </div>
              </div>
            )}

            {tab === "file" && step === 1 && sheet && (
              <div className="imx-cols">
                <div className="imx-cols-top">
                  <span className="imx-file-tag" title={fileName}><FileSpreadsheet size={15} aria-hidden="true" /> {fileName}</span>
                  {sheets.length > 1 && <label className="imx-inline">Sheet <select className="g-select" value={sheetNo} onChange={e => { pickSheet(sheets, Number(e.target.value), kind); setPage(0) }}>{sheets.map((s, i) => <option key={s.name + i} value={i}>{s.name}</option>)}</select></label>}
                  <span className="imx-muted">{n(sheet.total)} rows · {map.filter(Boolean).length} of {sheet.headers.length} columns matched</span>
                </div>
                {sheet.truncated && <div className="imx-note imx-warn"><CircleAlert size={14} aria-hidden="true" /> Only the first {n(sheet.rows.length)} rows will be checked. Split the file to import the rest.</div>}
                <div className="imx-cols-head"><span>Column in your file</span><span>First row</span><span>Goes into</span></div>
                <div ref={box.ref} className="imx-list">
                  {box.measured && colPage.items.map(({ h, i }) => (
                    <div key={i} className={`imx-col-row${map[i] ? " is-mapped" : ""}`}>
                      <span className="imx-col-name" title={h}>{h}</span><span className="imx-col-sample">{sheet.rows[0]?.[i] || "—"}</span>
                      <select className="g-select" aria-label={`Where ${h} goes`} value={map[i] ?? ""} onChange={e => setMap(m => m.map((v, k) => (k === i ? e.target.value : v === e.target.value ? "" : v)))}>
                        <option value="">Leave out</option>{CAT_FIELDS[kind].map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {tab === "file" && step === 2 && check && (
              <div className="imx-check">
                <div className="imx-tiles">
                  <button type="button" className={`imx-tile${view === "rows" ? " is-on" : ""}`} aria-pressed={view === "rows"} onClick={() => { setView("rows"); setPage(0) }}><b>{n(check.add)}</b><span>New</span></button>
                  <div className="imx-tile is-static"><b>{n(check.change)}</b><span>Will change</span></div>
                  <div className="imx-tile is-static"><b>{n(check.same)}</b><span>Already up to date</span></div>
                  <button type="button" className={`imx-tile${check.bad ? " is-err" : ""}${view === "problems" ? " is-on" : ""}`} aria-pressed={view === "problems"} onClick={() => { setView("problems"); setPage(0) }}><b>{n(check.bad)}</b><span>With a problem</span></button>
                </div>
                <div className="imx-muted">
                  {view === "problems" ? (check.bad ? `These rows won't be imported${check.bad > check.errors.length ? `; showing the first ${check.errors.length}` : ""}.` : "")
                    : check.sample.length ? `A sample of the ${KIND_WORD[check.kind]} from ${check.source}. Nothing is saved yet.` : ""}{check.note ? ` ${check.note}` : ""}
                </div>
                <div ref={box.ref} className="imx-list">
                  {box.measured && checkPage.items.map((r, i) => (
                    <div key={`${r.row}-${i}`} className="imx-row"><span className="imx-row-n">{r.row}</span><span className="imx-row-main"><b title={r.a}>{r.a}</b><small className={r.bad ? "is-err" : ""} title={r.b}>{r.b}</small></span></div>
                  ))}
                  {box.measured && !checkPage.items.length && <div className="imx-empty"><CheckCircle2 size={32} strokeWidth={1.6} aria-hidden="true" />{view === "problems" ? "No problems found." : "No rows can be imported. Look at the problems."}</div>}
                </div>
              </div>
            )}

            {tab === "file" && step === 3 && done && (
              <div className="ctl-empty">
                <span className="ctl-empty-ic" aria-hidden="true"><CheckCircle2 size={36} strokeWidth={1.6} /></span>
                <strong>{n(done.added)} {KIND_WORD[done.kind]} added, {n(done.changed)} changed</strong>
                <span>If something looks wrong, undo the import and the catalogue goes back to how it was.</span>
                <div>
                  <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setPopup({ kind: "undo", id: done.id, name: "this import" })}><Undo2 size={14} /> Undo</button>
                  <Link href={`/dashboard/catalogue${done.kind === "parts" ? "?tab=parts" : ""}`} className="g-btn g-btn-primary g-btn-sm">See the catalogue</Link>
                </div>
              </div>
            )}

            {tab === "us" && (
              <form id="csp-us" className="csp-us" onSubmit={e => { e.preventDefault(); checkUs() }}>
                <div className="ctl-empty"><span className="ctl-empty-ic" aria-hidden="true"><Globe size={34} strokeWidth={1.6} /></span><strong>Models sold in the United States</strong>
                  <span>Free public data from NHTSA, the US road safety agency: makes, models and years. Cars sold in East Africa can differ, so use your suppliers&apos; files for local versions.</span></div>
                <div className="ctl-fields csp-form">
                  <label className="ctl-f csp-full"><span className="g-label">Makes, up to 10</span><input className="g-input" value={us.makes} onChange={e => setUs(v => ({ ...v, makes: e.target.value }))} placeholder="Toyota, Nissan" /></label>
                  <label className="ctl-f"><span className="g-label">From year</span><input className="g-input" inputMode="numeric" maxLength={4} value={us.from} onChange={e => setUs(v => ({ ...v, from: e.target.value }))} /></label>
                  <label className="ctl-f"><span className="g-label">To year</span><input className="g-input" inputMode="numeric" maxLength={4} value={us.to} onChange={e => setUs(v => ({ ...v, to: e.target.value }))} /></label>
                </div>
              </form>
            )}

            {tab === "history" && (
              <div ref={box.ref} className="imx-list csp-hist">
                {imports.length === 0 ? (
                  <div className="ctl-empty"><span className="ctl-empty-ic" aria-hidden="true"><History size={34} strokeWidth={1.6} /></span><strong>No imports yet</strong><span>Each file you check or import is listed here, with a way to undo it.</span>
                    <div><button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => show("file")}><Upload size={14} /> Import a file</button></div></div>
                ) : box.measured && hist.items.map(i => {
                  const s = STATUS[i.status] ?? { l: i.status, c: "is-same" }
                  return (
                    <div key={i.id} className="imx-row">
                      <span className="imx-row-main"><b title={i.source_name}>{i.source_name}</b>
                        <small>{when(i.created_at)} · {n(i.rows_inserted)} {i.status === "preview" ? "new" : "added"}{i.rows_updated ? `, ${n(i.rows_updated)} changed` : ""}{i.rows_rejected ? `, ${n(i.rows_rejected)} with a problem` : ""} · {KIND_WORD[i.kind] ?? i.kind}</small></span>
                      <span className={`imx-badge ${s.c}`}>{s.l}</span>
                      {canManage && i.status === "completed" && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setPopup({ kind: "undo", id: i.id, name: i.source_name })}><Undo2 size={14} /> Undo</button>}
                      {canManage && i.status === "preview" && <>
                        <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={!!busy} onClick={() => resume(i)}>{busy === i.id ? "Opening…" : "Continue"}</button>
                        <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label={`Discard ${i.source_name}`} title="Discard" onClick={() => setPopup({ kind: "discard", id: i.id, name: i.source_name })}><Trash2 size={14} /></button></>}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          <footer className="cpd-foot">
            <span className="csp-foot-btns">
              {tab === "file" && (step === 1 || step === 2) && <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={!!busy} onClick={() => (step === 2 && !sheet ? reset() : to(step - 1))}>Back</button>}
              {tab === "file" && step === 3 && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={reset}>Import another</button>}
              {!canManage ? "Only a manager can import." : tab === "file" && step === 0 ? (fileName ? needSrc : "Nothing is saved until you've checked it.") : tab === "file" && step === 1 && missing.length ? `Still needed: ${missing.join(", ")}`
                : tab === "history" && imports.length ? `${hist.from + 1}–${hist.to} of ${imports.length} import${imports.length === 1 ? "" : "s"}` : ""}
            </span>
            <span className="csp-foot-btns">
              {tab === "file" && step === 1 && <Pager page={colPage.pg} pages={colPage.pages} onPage={setPage} />}
              {tab === "file" && step === 2 && <Pager page={checkPage.pg} pages={checkPage.pages} onPage={setPage} />}
              {tab === "history" && <Pager page={hist.pg} pages={hist.pages} onPage={setPage} />}
              {tab === "file" && step === 0 && <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!sheet || !!needSrc || !!busy || !canManage} onClick={() => to(1)}>Match columns</button>}
              {tab === "file" && step === 1 && <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!!missing.length || !!busy} onClick={checkFile}>{busy === "check" ? "Checking…" : "Check the rows"}</button>}
              {tab === "file" && step === 2 && <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!!busy || !canManage || !changes} onClick={apply}>{busy === "apply" ? "Importing…" : changes ? `Import ${n(changes)}` : "Nothing to import"}</button>}
              {tab === "us" && <button type="submit" form="csp-us" className="g-btn g-btn-primary g-btn-sm" disabled={!!busy || !canManage}>{busy === "us" ? "Fetching…" : "Find models"}</button>}
            </span>
          </footer>
          {toast && <div className="ctl-toast" role="status">{toast}<button type="button" onClick={() => setToast("")} aria-label="Dismiss"><X size={13} /></button></div>}
        </section>
      </main>

      {popup && <ConfirmDialog title={popup.kind === "undo" ? `Undo ${popup.name}?` : `Discard ${popup.name}?`} submit={popup.kind === "undo" ? "Undo import" : "Discard"} onClose={close}
        run={() => (popup.kind === "undo" ? send(`imports/${popup.id}/rollback`, "POST") : send(`imports/${popup.id}`, "DELETE"))}
        onDone={() => { setPopup(null); setToast(popup.kind === "undo" ? "Import undone." : "Discarded."); if (popup.id === (done?.id ?? check?.id)) { setCheck(null); setDone(null); setStep(0) } router.refresh() }}>
        {popup.kind === "undo" ? "Everything this import added is removed, and everything it changed goes back to how it was before." : "The checked rows are thrown away. Nothing in the catalogue changes."}
      </ConfirmDialog>}
    </>
  )
}
