"use client"

/**
 * Settings ▸ CCTV Cameras ▸ Wall layout: how the GMS "Live CCTV" view lays cameras out.
 * Saved as workspace prefs (cctvPerPage, cctvShowLogs) through /api/settings, section "cctv".
 */
import { useEffect, useState } from "react"
import { Check, CheckCircle, LayoutGrid } from "lucide-react"
import "./cctv-wall-settings.css"

export type CctvPerPage = "auto" | "1" | "2" | "4" | "6" | "9"

export const CCTV_PER_PAGE_OPTIONS: { value: CctvPerPage; label: string; hint: string }[] = [
  { value: "auto", label: "Fit screen", hint: "As many as fit at a watchable size" },
  { value: "1", label: "1", hint: "One camera, full size" },
  { value: "2", label: "2", hint: "Side by side" },
  { value: "4", label: "4", hint: "2 × 2" },
  { value: "6", label: "6", hint: "3 × 2" },
  { value: "9", label: "9", hint: "3 × 3" },
]

export function CctvWallSettings({ canEdit }: { canEdit: boolean }) {
  const [perPage, setPerPage] = useState<CctvPerPage>("auto")
  const [showLogs, setShowLogs] = useState(true)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetch("/api/settings")
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (d?.meta?.cctvPerPage) setPerPage(d.meta.cctvPerPage)
        if (typeof d?.meta?.cctvShowLogs === "boolean") setShowLogs(d.meta.cctvShowLogs)
      })
      .finally(() => setLoaded(true))
  }, [])

  async function save(e: React.FormEvent) {
    e.preventDefault()
    setSaving(true); setSaved(false); setError(null)
    try {
      const res = await fetch("/api/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ section: "cctv", cctvPerPage: perPage, cctvShowLogs: String(showLogs) }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        throw new Error((body as { error?: string }).error ?? "Could not save the wall layout.")
      }
      setSaved(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={save} className="st-mb24 cctv-wall-settings" aria-busy={!loaded}>
      <div className="st-sec-title"><LayoutGrid size={15} aria-hidden="true" />Live CCTV wall</div>
      <div className="st-sec-desc">
        How the Service board&apos;s Live CCTV view lays cameras out. Cameras always fit the screen; when there are more
        than one page holds, the wall pages through them instead of scrolling.
      </div>
      <div className="st-divider" />

      <div className="st-label" id="cctv-per-page-lbl">Cameras per page</div>
      <div className="cctv-wall-options" role="radiogroup" aria-labelledby="cctv-per-page-lbl">
        {CCTV_PER_PAGE_OPTIONS.map(o => (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={perPage === o.value}
            className={`cctv-wall-opt${perPage === o.value ? " is-on" : ""}`}
            onClick={() => { setPerPage(o.value); setSaved(false) }}
            disabled={!canEdit}
          >
            <strong>{o.label}</strong>
            <small>{o.hint}</small>
          </button>
        ))}
      </div>

      <div className="st-toggle-row" style={{ marginTop: 14 }}>
        <div>
          <div className="st-label">Show event log</div>
          <div className="st-sub">A strip under the cameras with each camera&apos;s latest motion and capture events.</div>
        </div>
        <div
          className="st-toggle"
          data-on={String(showLogs)}
          onClick={() => { if (canEdit) { setShowLogs(v => !v); setSaved(false) } }}
          onKeyDown={e => { if (canEdit && (e.key === " " || e.key === "Enter")) { e.preventDefault(); setShowLogs(v => !v); setSaved(false) } }}
          role="switch"
          tabIndex={0}
          aria-checked={showLogs}
          aria-label="Show event log"
        >
          <div className="st-toggle-knob" data-on={String(showLogs)} />
        </div>
      </div>

      {canEdit && (
        <div className="st-save-bar">
          <button type="submit" className="g-btn g-btn-primary" disabled={saving || !loaded}>
            <Check size={14} /> {saving ? "Saving…" : "Save layout"}
          </button>
          {error && <span role="alert" style={{ color: "var(--st-red)", fontSize: 13, fontWeight: 600 }}>{error}</span>}
          {saved && <span className="st-saved"><CheckCircle size={14} /> Saved</span>}
        </div>
      )}
    </form>
  )
}
