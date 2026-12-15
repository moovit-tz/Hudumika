"use client"

/**
 * Import popup, shared by every Gulax list that takes a spreadsheet (store products, hire equipment,
 * services, vehicles). Four steps, each fitting the popup without scrolling: choose a file (CSV or
 * Excel, or download a template), match its columns, check what will happen row by row, then import.
 * A History tab lists past imports with Undo. Nothing is written until "Import" on the check step.
 */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import {
  AlertTriangle, ArrowLeft, ArrowRight, Check, ChevronLeft, ChevronRight, Download, FileSpreadsheet,
  History, Loader2, RotateCcw, Upload, X,
} from "lucide-react"
import { IMPORT_SPECS, IMPORT_MAX_ROWS, guessField, type ImportKind } from "@/lib/imports/fields"
import "./import-dialog.css"

type Sheet = { name: string; headers: string[]; rows: string[][]; total: number; truncated: boolean }
type Row = { row: number; key: string; label: string; action: "create" | "update" | "unchanged" | "skip" | "error"; changes: string[]; errors: string[]; warnings: string[] }
type Preview = { counts: { create: number; update: number; unchanged: number; error: number }; rows: Row[] }
type Applied = { importId: string | null; counts: { created: number; updated: number; skipped: number; failed: number }; rows: (Row & { done: string; error?: string })[] }
type Past = { id: string; file_name: string; sheet_name: string | null; status: string; rows_total: number; rows_created: number; rows_updated: number; rows_skipped: number; rows_failed: number; created_by_name: string | null; created_at: string }

type Step = "file" | "columns" | "check" | "done"

async function json<T>(res: Response): Promise<T> {
  const d = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((d as { error?: string }).error ?? "That didn't work")
  return d as T
}

/** How many fixed-height rows fit in an element, kept up to date as it resizes. */
function useFit(rowH: number, min = 3) {
  const ref = useRef<HTMLDivElement | null>(null)
  const [n, setN] = useState(min)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => setN(Math.max(min, Math.floor(el.clientHeight / rowH)))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  })
  return [ref, n] as const
}

function Pager({ page, pages, onPage, label }: { page: number; pages: number; onPage: (p: number) => void; label: string }) {
  if (pages <= 1) return null
  return (
    <div className="imx-pager" role="group" aria-label={`${label} pages`}>
      <button type="button" onClick={() => onPage(page - 1)} disabled={page <= 0} aria-label={`Previous ${label}`}><ChevronLeft size={14} /></button>
      <span>{page + 1} / {pages}</span>
      <button type="button" onClick={() => onPage(page + 1)} disabled={page >= pages - 1} aria-label={`Next ${label}`}><ChevronRight size={14} /></button>
    </div>
  )
}

const fmtDate = (s: string) => new Date(s).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })

export function ImportButton({ kind, context, onImported, className, label = "Import" }: {
  kind: ImportKind
  context?: { industry?: string | null }
  onImported?: () => void
  className?: string
  label?: string
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className={className ?? "g-btn g-btn-outline"} onClick={() => setOpen(true)}>
        <Upload size={15} /> {label}
      </button>
      {open && <ImportDialog kind={kind} context={context} onClose={() => setOpen(false)} onImported={onImported} />}
    </>
  )
}

export function ImportDialog({ kind, context, onClose, onImported }: {
  kind: ImportKind
  context?: { industry?: string | null }
  onClose: () => void
  onImported?: () => void
}) {
  const spec = IMPORT_SPECS[kind]
  const [mounted, setMounted] = useState(false)
  const [tab, setTab] = useState<"import" | "history">("import")
  const [step, setStep] = useState<Step>("file")
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [fileName, setFileName] = useState("")
  const [sheets, setSheets] = useState<Sheet[]>([])
  const [sheetIx, setSheetIx] = useState(0)
  const [mapping, setMapping] = useState<string[]>([])
  const [onMatch, setOnMatch] = useState<"update" | "skip">("update")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [filter, setFilter] = useState<"all" | Row["action"]>("all")
  const [applied, setApplied] = useState<Applied | null>(null)
  const [undone, setUndone] = useState<string | null>(null)
  const [past, setPast] = useState<Past[] | null>(null)
  const [page, setPage] = useState(0)
  const [drag, setDrag] = useState(false)
  const fileInput = useRef<HTMLInputElement | null>(null)
  const [listRef, perPage] = useFit(52)

  useEffect(() => { setMounted(true) }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [busy, onClose])
  useEffect(() => { setPage(0) }, [step, tab, filter, sheetIx])

  const sheet = sheets[sheetIx]

  const loadHistory = useCallback(async () => {
    try { setPast((await json<{ imports: Past[] }>(await fetch(`/api/imports?kind=${kind}`, { cache: "no-store" }))).imports) }
    catch (e) { setError(e instanceof Error ? e.message : "Couldn't load past imports") }
  }, [kind])
  useEffect(() => { loadHistory() }, [loadHistory])

  function pickSheet(ix: number, list = sheets) {
    setSheetIx(ix)
    const s = list[ix]
    const used = new Set<string>()
    setMapping(s.headers.map(h => {
      const f = guessField(h, spec)
      if (!f || used.has(f)) return ""
      used.add(f)
      return f
    }))
  }

  async function upload(file: File) {
    setError(null); setBusy("Reading the file…")
    try {
      const fd = new FormData()
      fd.append("file", file)
      const d = await json<{ fileName: string; sheets: Sheet[] }>(await fetch("/api/imports/parse", { method: "POST", body: fd }))
      setFileName(d.fileName); setSheets(d.sheets); pickSheet(0, d.sheets); setStep("columns")
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't read that file") }
    finally { setBusy(null); if (fileInput.current) fileInput.current.value = "" }
  }

  const rows = useMemo(() => {
    if (!sheet) return []
    return sheet.rows.map(r => {
      const o: Record<string, string> = {}
      mapping.forEach((f, i) => { if (f) o[f] = r[i] ?? "" })
      return o
    })
  }, [sheet, mapping])
  const mapped = new Set(mapping.filter(Boolean))
  const missing = spec.fields.filter(f => f.required && !mapped.has(f.key))

  async function check() {
    setError(null); setBusy("Checking every row…")
    try {
      setPreview(await json<Preview>(await fetch("/api/imports/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, mode: "preview", rows, context }) })))
      setFilter("all"); setStep("check")
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't check the rows") }
    finally { setBusy(null) }
  }

  async function apply() {
    setError(null); setBusy("Importing…")
    try {
      const d = await json<Applied>(await fetch("/api/imports/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, mode: "apply", rows, onMatch, fileName, sheetName: sheets.length > 1 ? sheet?.name : null, context }) }))
      setApplied(d); setUndone(null); setFilter("all"); setStep("done")
      if (d.counts.created + d.counts.updated > 0) onImported?.()
      loadHistory()
    } catch (e) { setError(e instanceof Error ? e.message : "The import didn't run") }
    finally { setBusy(null) }
  }

  async function undo(id: string) {
    setError(null); setBusy("Undoing…")
    try {
      const d = await json<{ undone: number; failed: { label: string; error?: string }[] }>(await fetch(`/api/imports/${id}/undo`, { method: "POST" }))
      setUndone(d.failed.length ? `Undid ${d.undone}; ${d.failed.length} couldn't be undone (${d.failed.slice(0, 2).map(f => `${f.label}: ${f.error}`).join("; ")})` : `Undone: added ${spec.nounPlural} removed and changed ones put back (${d.undone} in all).`)
      onImported?.()
      loadHistory()
    } catch (e) { setError(e instanceof Error ? e.message : "Couldn't undo the import") }
    finally { setBusy(null) }
  }

  function reset() {
    setStep("file"); setSheets([]); setMapping([]); setPreview(null); setApplied(null); setUndone(null); setFileName(""); setError(null)
  }

  // ── Step bodies ──
  const pageOf = <T,>(list: T[]) => {
    const pages = Math.max(1, Math.ceil(list.length / perPage))
    const p = Math.min(page, pages - 1)
    return { slice: list.slice(p * perPage, p * perPage + perPage), pages, p }
  }

  const fileStep = (
    <div className="imx-file">
      <div
        className={`imx-drop${drag ? " is-drag" : ""}`}
        role="button" tabIndex={0} aria-label="Choose a CSV or Excel file"
        onClick={() => fileInput.current?.click()}
        onKeyDown={e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); fileInput.current?.click() } }}
        onDragOver={e => { e.preventDefault(); setDrag(true) }}
        onDragLeave={() => setDrag(false)}
        onDrop={e => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f) upload(f) }}
      >
        <span className="imx-drop-ic"><FileSpreadsheet size={30} aria-hidden="true" /></span>
        <strong>Drop a CSV or Excel file here</strong>
        <span>or click to choose one · .xlsx or .csv · up to {IMPORT_MAX_ROWS.toLocaleString()} rows</span>
        <input ref={fileInput} type="file" hidden accept=".csv,.xlsx,.xlsm,.txt,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" aria-label="Spreadsheet file"
          onChange={e => { const f = e.target.files?.[0]; if (f) upload(f) }} />
      </div>
      <div className="imx-side">
        <div className="imx-side-h">Start from a template</div>
        <p>The columns {spec.title.toLowerCase()} take, with an example row. The Excel one explains each column on a second sheet.</p>
        <div className="imx-side-btns">
          <a className="g-btn g-btn-outline g-btn-sm" href={`/api/imports/template?kind=${kind}&format=xlsx`} download><Download size={14} /> Excel template</a>
          <a className="g-btn g-btn-outline g-btn-sm" href={`/api/imports/template?kind=${kind}&format=csv`} download><Download size={14} /> CSV template</a>
        </div>
        <div className="imx-side-h">Matching</div>
        <p>{spec.matchHint} Nothing is saved until you've checked the rows.</p>
        <div className="imx-side-h">Required</div>
        <div className="imx-chips">{spec.fields.filter(f => f.required).map(f => <span key={f.key} className="imx-chip">{f.label}</span>)}</div>
      </div>
    </div>
  )

  const colPage = pageOf(sheet?.headers.map((h, i) => ({ h, i })) ?? [])
  const columnsStep = sheet && (
    <div className="imx-cols">
      <div className="imx-cols-top">
        <span className="imx-file-tag"><FileSpreadsheet size={14} aria-hidden="true" /> {fileName}</span>
        {sheets.length > 1 && (
          <label className="imx-inline">
            <span>Sheet</span>
            <select className="g-select" value={sheetIx} onChange={e => pickSheet(Number(e.target.value))} aria-label="Sheet to import">
              {sheets.map((s, i) => <option key={s.name + i} value={i}>{s.name} ({s.total} rows)</option>)}
            </select>
          </label>
        )}
        <span className="imx-muted">{sheet.rows.length.toLocaleString()} rows{sheet.truncated ? ` (first ${IMPORT_MAX_ROWS.toLocaleString()} of ${sheet.total.toLocaleString()})` : ""}</span>
      </div>
      <div className="imx-cols-head" aria-hidden="true"><span>Column in your file</span><span>First value</span><span>Goes into</span></div>
      <div className="imx-list" ref={listRef}>
        {colPage.slice.map(({ h, i }) => (
          <div key={i} className={`imx-col-row${mapping[i] ? " is-mapped" : ""}`}>
            <span className="imx-col-name" title={h}>{h}</span>
            <span className="imx-col-sample" title={sheet.rows[0]?.[i] ?? ""}>{sheet.rows[0]?.[i] || "—"}</span>
            <select className="g-select" aria-label={`Field for column ${h}`} value={mapping[i] ?? ""}
              onChange={e => { const v = e.target.value; setMapping(m => m.map((x, j) => j === i ? v : x === v && v ? "" : x)) }}>
              <option value="">Don&apos;t import</option>
              {spec.fields.map(f => <option key={f.key} value={f.key}>{f.label}{f.required ? " *" : ""}</option>)}
            </select>
          </div>
        ))}
      </div>
      <div className="imx-cols-foot">
        {missing.length > 0
          ? <span className="imx-warn"><AlertTriangle size={14} aria-hidden="true" /> Not matched: {missing.map(f => f.label).join(", ")}. New {spec.nounPlural} need these; existing ones can be updated without them.</span>
          : <span className="imx-muted">{mapped.size} of {spec.fields.length} fields matched.</span>}
        <Pager page={colPage.p} pages={colPage.pages} onPage={setPage} label="columns" />
      </div>
      <fieldset className="imx-match">
        <legend>When a row matches an existing {spec.noun}</legend>
        <label><input type="radio" name="imx-onmatch" checked={onMatch === "update"} onChange={() => setOnMatch("update")} /> Update it</label>
        <label><input type="radio" name="imx-onmatch" checked={onMatch === "skip"} onChange={() => setOnMatch("skip")} /> Leave it as it is</label>
      </fieldset>
    </div>
  )

  const ACTION: Record<Row["action"], [string, string]> = {
    create: ["New", "is-new"], update: ["Update", "is-upd"], unchanged: ["No change", "is-same"], skip: ["Skip", "is-same"], error: ["Problem", "is-err"],
  }
  const shownRows = preview ? preview.rows.filter(r => filter === "all" || r.action === filter) : []
  const checkPage = pageOf(shownRows)
  const effective = (r: Row) => (r.action === "update" && onMatch === "skip" ? "skip" : r.action)
  const willWrite = preview ? preview.counts.create + (onMatch === "update" ? preview.counts.update : 0) : 0
  const checkStep = preview && (
    <div className="imx-check">
      <div className="imx-tiles" role="group" aria-label="Filter rows">
        {([["all", "All rows", preview.rows.length], ["create", "New", preview.counts.create], ["update", onMatch === "update" ? "Will update" : "Matched (skipped)", preview.counts.update], ["unchanged", "No change", preview.counts.unchanged], ["error", "Problems", preview.counts.error]] as const).map(([k, l, n]) => (
          <button key={k} type="button" className={`imx-tile${filter === k ? " is-on" : ""}${k === "error" && n > 0 ? " is-err" : ""}`} aria-pressed={filter === k} onClick={() => setFilter(k)}>
            <b>{n.toLocaleString()}</b><span>{l}</span>
          </button>
        ))}
      </div>
      <div className="imx-list" ref={listRef}>
        {checkPage.slice.length === 0 ? <div className="imx-empty">No rows here.</div> : checkPage.slice.map(r => {
          const a = effective(r)
          const note = r.errors.length ? r.errors.join("; ") : a === "update" ? `Changes ${r.changes.join(", ")}` : a === "skip" ? "Matches an existing one; left as it is" : a === "unchanged" ? "Already the same" : ""
          return (
            <div key={r.row} className="imx-row">
              <span className="imx-row-n">{r.row}</span>
              <span className="imx-row-main">
                <b title={r.label}>{r.label || "(blank)"}</b>
                <small className={r.errors.length ? "is-err" : ""} title={[note, ...r.warnings].join(" · ")}>{[r.key && r.key !== r.label ? r.key : "", note, ...r.warnings].filter(Boolean).join(" · ") || "Ready"}</small>
              </span>
              <span className={`imx-badge ${ACTION[a][1]}`}>{ACTION[a][0]}</span>
            </div>
          )
        })}
      </div>
      <div className="imx-cols-foot">
        <span className="imx-muted">{preview.counts.error > 0 ? `${preview.counts.error} row${preview.counts.error === 1 ? "" : "s"} with problems will be left out. Fix them in the file and import again.` : "Every row passed its checks."}</span>
        <Pager page={checkPage.p} pages={checkPage.pages} onPage={setPage} label="rows" />
      </div>
    </div>
  )

  const doneRows = applied ? applied.rows.filter(r => r.done === "failed" || r.warnings.length) : []
  const donePage = pageOf(doneRows)
  const doneStep = applied && (
    <div className="imx-check">
      <div className="imx-tiles">
        {([["Added", applied.counts.created], ["Updated", applied.counts.updated], ["Skipped", applied.counts.skipped], ["Failed", applied.counts.failed]] as const).map(([l, n]) => (
          <div key={l} className={`imx-tile is-static${l === "Failed" && n > 0 ? " is-err" : ""}`}><b>{n.toLocaleString()}</b><span>{l}</span></div>
        ))}
      </div>
      {undone && <div className="imx-note" role="status"><RotateCcw size={14} aria-hidden="true" /> {undone}</div>}
      <div className="imx-list" ref={listRef}>
        {doneRows.length === 0 ? (
          <div className="imx-empty is-good"><Check size={22} aria-hidden="true" /> {applied.counts.created + applied.counts.updated > 0 ? `Done. ${spec.title} now include these rows.` : "Nothing needed changing."}</div>
        ) : donePage.slice.map(r => (
          <div key={r.row} className="imx-row">
            <span className="imx-row-n">{r.row}</span>
            <span className="imx-row-main"><b title={r.label}>{r.label || r.key || "(blank)"}</b><small className={r.done === "failed" ? "is-err" : ""}>{r.done === "failed" ? r.error : r.warnings.join(" · ")}</small></span>
            <span className={`imx-badge ${r.done === "failed" ? "is-err" : r.done === "created" ? "is-new" : "is-upd"}`}>{r.done === "failed" ? "Failed" : r.done === "created" ? "Added" : r.done === "updated" ? "Updated" : "Skipped"}</span>
          </div>
        ))}
      </div>
      <div className="imx-cols-foot">
        <span className="imx-muted">{doneRows.length ? "Rows that failed or need a look." : ""}</span>
        <Pager page={donePage.p} pages={donePage.pages} onPage={setPage} label="rows" />
      </div>
    </div>
  )

  const histPage = pageOf(past ?? [])
  const historyTab = (
    <div className="imx-check">
      {undone && tab === "history" && <div className="imx-note" role="status"><RotateCcw size={14} aria-hidden="true" /> {undone}</div>}
      <div className="imx-list" ref={listRef}>
        {past === null ? <div className="imx-empty"><Loader2 size={18} className="imx-spin" aria-hidden="true" /> Loading…</div>
          : past.length === 0 ? <div className="imx-empty"><History size={22} aria-hidden="true" /> No {spec.nounPlural} imported yet.</div>
            : histPage.slice.map(p => (
              <div key={p.id} className="imx-row">
                <span className="imx-row-ic"><FileSpreadsheet size={15} aria-hidden="true" /></span>
                <span className="imx-row-main">
                  <b title={p.file_name}>{p.file_name}{p.sheet_name ? ` › ${p.sheet_name}` : ""}</b>
                  <small>{fmtDate(p.created_at)}{p.created_by_name ? ` · ${p.created_by_name}` : ""} · {p.rows_created} added, {p.rows_updated} updated{p.rows_failed ? `, ${p.rows_failed} failed` : ""}</small>
                </span>
                {p.status === "applied" ? (
                  <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={!!busy} onClick={() => undo(p.id)} aria-label={`Undo import of ${p.file_name}`}><RotateCcw size={13} /> Undo</button>
                ) : <span className="imx-badge is-same">{p.status === "undoing" ? "Undoing" : p.status === "partly_undone" ? "Partly undone" : "Undone"}</span>}
              </div>
            ))}
      </div>
      <div className="imx-cols-foot"><span className="imx-muted">Undo removes what an import added and puts back what it changed.</span><Pager page={histPage.p} pages={histPage.pages} onPage={setPage} label="imports" /></div>
    </div>
  )

  const STEPS: [Step, string][] = [["file", "File"], ["columns", "Columns"], ["check", "Check"], ["done", "Done"]]
  const stepIx = STEPS.findIndex(s => s[0] === step)

  if (!mounted) return null
  return createPortal(
    <div className="g-modal-backdrop imx-backdrop" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="g-modal imx-modal" role="dialog" aria-modal="true" aria-labelledby="imx-title">
        <div className="g-modal-header">
          <div className="g-modal-title" id="imx-title"><Upload size={16} aria-hidden="true" /> Import {spec.title.toLowerCase()}</div>
          <div className="imx-tabs" role="tablist" aria-label="Import">
            <button type="button" role="tab" aria-selected={tab === "import"} className={tab === "import" ? "is-on" : ""} onClick={() => setTab("import")}><Upload size={13} /> Import</button>
            <button type="button" role="tab" aria-selected={tab === "history"} className={tab === "history" ? "is-on" : ""} onClick={() => setTab("history")}><History size={13} /> History{past?.length ? ` (${past.length})` : ""}</button>
          </div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={!!busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body imx-body">
          {tab === "import" && (
            <ol className="imx-steps" aria-label="Steps">
              {STEPS.map(([k, l], i) => <li key={k} className={i < stepIx ? "is-done" : i === stepIx ? "is-on" : ""} aria-current={i === stepIx ? "step" : undefined}><span>{i < stepIx ? <Check size={11} /> : i + 1}</span>{l}</li>)}
            </ol>
          )}
          {error && <div className="imx-error" role="alert"><AlertTriangle size={14} aria-hidden="true" /> {error}</div>}
          {busy && <div className="imx-busy" role="status"><Loader2 size={16} className="imx-spin" aria-hidden="true" /> {busy}</div>}
          <div className="imx-stage">
            {tab === "history" ? historyTab : step === "file" ? fileStep : step === "columns" ? columnsStep : step === "check" ? checkStep : doneStep}
          </div>
        </div>
        <div className="g-modal-footer">
          {tab === "import" && step === "columns" && <>
            <button type="button" className="g-btn g-btn-ghost" onClick={reset} disabled={!!busy}><ArrowLeft size={14} /> Another file</button>
            <button type="button" className="g-btn g-btn-primary" onClick={check} disabled={!!busy || mapped.size === 0 || rows.length === 0}>Check rows <ArrowRight size={14} /></button>
          </>}
          {tab === "import" && step === "check" && <>
            <button type="button" className="g-btn g-btn-ghost" onClick={() => setStep("columns")} disabled={!!busy}><ArrowLeft size={14} /> Columns</button>
            <button type="button" className="g-btn g-btn-primary" onClick={apply} disabled={!!busy || willWrite === 0}>
              <Upload size={14} /> {willWrite === 0 ? "Nothing to import" : `Import ${willWrite.toLocaleString()} ${willWrite === 1 ? spec.noun : spec.nounPlural}`}
            </button>
          </>}
          {tab === "import" && step === "done" && <>
            {applied?.importId && !undone && <button type="button" className="g-btn g-btn-ghost" onClick={() => undo(applied.importId!)} disabled={!!busy}><RotateCcw size={14} /> Undo this import</button>}
            <button type="button" className="g-btn g-btn-outline" onClick={reset} disabled={!!busy}>Import another file</button>
            <button type="button" className="g-btn g-btn-primary" onClick={onClose} disabled={!!busy}>Close</button>
          </>}
          {(tab === "history" || step === "file") && <button type="button" className="g-btn g-btn-outline" onClick={onClose} disabled={!!busy}>Close</button>}
        </div>
      </div>
    </div>,
    document.body,
  )
}
