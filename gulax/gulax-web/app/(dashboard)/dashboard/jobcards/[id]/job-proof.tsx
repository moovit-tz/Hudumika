"use client"

/**
 * Proof for a step check or a work line: photos, videos and OBD / diagnostic reports.
 * ProofButton shows the count (and whether proof is required); ProofModal lists, adds and
 * removes files, and lets a manager mark a work line as needing proof before it can be ticked.
 */
import { useEffect, useRef, useState, type ReactNode } from "react"
import { Camera, FileText, Film, Paperclip, Trash2, Upload, X } from "lucide-react"
import { ACCEPT_EVIDENCE, evidenceFor, type Evidence } from "@/lib/job-workflow"
import { evidenceUrl, type JobWorkflow } from "./use-job-workflow"

const KIND_ICON = { photo: Camera, video: Film, document: FileText } as const
const size = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)

export function ProofButton({ count, required, onClick, label }: { count: number; required?: boolean; onClick: () => void; label: string }) {
  const missing = required && count === 0
  return (
    <button type="button" className={`jpf-btn${count ? " has" : ""}${missing ? " is-missing" : ""}`} onClick={onClick}
      aria-label={`${label}: ${count} proof file${count === 1 ? "" : "s"}${missing ? ", proof required" : ""}`} title={missing ? "Proof required" : "Proof"}>
      <Paperclip size={13} />{count > 0 ? count : missing ? "!" : null}
    </button>
  )
}

/** Thumbnails/links for a list of proof files. */
export function ProofThumbs({ items, url, onRemove, busy }: { items: Evidence[]; url: (file: string) => string; onRemove?: (e: Evidence) => void; busy?: boolean }) {
  if (items.length === 0) return null
  return (
    <ul className="jpf-thumbs">
      {items.map(e => {
        const Icon = KIND_ICON[e.kind]
        return (
          <li key={e.id} className="jpf-thumb">
            <a href={url(e.file)} target="_blank" rel="noreferrer" className="jpf-thumb-media" aria-label={`Open ${e.name}`}>
              {e.kind === "photo"
                // eslint-disable-next-line @next/next/no-img-element
                ? <img src={url(e.file)} alt={e.caption || e.name} loading="lazy" />
                : <span className="jpf-thumb-icon"><Icon size={20} /></span>}
            </a>
            <span className="jpf-thumb-cap" title={e.caption || e.name}>{e.caption || e.name}</span>
            <span className="jpf-thumb-meta">{e.kind === "document" ? "Report" : e.kind === "video" ? "Video" : "Photo"} · {size(e.size)}</span>
            {onRemove && (
              <button type="button" className="jpf-thumb-del" onClick={() => onRemove(e)} disabled={busy} aria-label={`Remove ${e.name}`}><Trash2 size={13} /></button>
            )}
          </li>
        )
      })}
    </ul>
  )
}

export function ProofModal({ jobId, flow, stage, target, title, canEdit, canRequire, onClose, extra }: {
  jobId: string; flow: JobWorkflow; stage: string; target: string | null; title: string
  canEdit: boolean; canRequire?: boolean; onClose: () => void; extra?: ReactNode
}) {
  const input = useRef<HTMLInputElement>(null)
  const [caption, setCaption] = useState("")
  const items = evidenceFor(flow.wf, target).filter(e => target !== null || e.stage === stage)
  const required = target ? Boolean(flow.wf.proof_required?.[target]) : false

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [onClose])

  async function pick(files: FileList | null) {
    if (!files) return
    for (const f of Array.from(files)) await flow.upload(f, stage, target, caption.trim() || undefined)
    setCaption("")
    if (input.current) input.current.value = ""
  }

  return (
    <div className="g-modal-backdrop jcx-modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal jcx-modal is-wide" role="dialog" aria-modal="true" aria-label={`Proof: ${title}`}>
        <div className="g-modal-header jcx-modal-head">
          <div className="g-modal-title jcx-modal-title"><Paperclip size={17} /> Proof · {title}</div>
          <button type="button" className="jcx-icon-btn" onClick={onClose} aria-label="Close"><X size={16} /></button>
        </div>
        <div className="g-modal-body jcx-modal-body" style={{ display: "grid", gap: 14 }}>
          {canRequire && target && (
            <label className="jpf-require">
              <input type="checkbox" checked={required} disabled={flow.saving}
                onChange={e => void flow.apply({ op: "proof_required", target, value: e.target.checked })} />
              <span><strong>Needs proof</strong> — it can&apos;t be ticked done until a photo, video or report is attached.</span>
            </label>
          )}
          {extra}
          {items.length === 0
            ? <p className="g-td-muted" style={{ margin: 0 }}>Nothing attached yet.</p>
            : <ProofThumbs items={items} url={f => evidenceUrl(jobId, f)} onRemove={canEdit ? e => { if (confirm(`Remove ${e.name}?`)) void flow.remove(e.file) } : undefined} busy={flow.saving} />}
          {canEdit && (
            <div className="jpf-add">
              <input className="g-input" value={caption} onChange={e => setCaption(e.target.value)} placeholder="Caption (optional), e.g. “Old pads, 2 mm left”" aria-label="Caption" />
              <input ref={input} type="file" accept={ACCEPT_EVIDENCE} multiple hidden onChange={e => void pick(e.target.files)} />
              <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => input.current?.click()} disabled={flow.saving}>
                <Upload size={14} /> {flow.saving ? "Uploading…" : "Add photo, video or report"}
              </button>
              <p className="g-td-sm" style={{ margin: 0 }}>Photos up to 10 MB, videos up to 100 MB, OBD or test reports (PDF, CSV, TXT) up to 10 MB. On a phone you can take the photo or video with the camera.</p>
            </div>
          )}
          {flow.error && <p role="alert" style={{ margin: 0, color: "#b91c1c", fontSize: 13 }}>{flow.error}</p>}
        </div>
      </div>
    </div>
  )
}
