"use client"

import { useEffect } from "react"
import { createPortal } from "react-dom"
import { X } from "lucide-react"

export type Service = { id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string }
export type WashVisit = { id: string; number: string; registration: string; customer: { id: string; name: string } | null }

export async function postWash(path: string, body: unknown, method: "POST" | "PATCH" = "POST") {
  const r = await fetch(`/api/yard/${path}`, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null)
  const d = (await r?.json().catch(() => null) ?? {}) as Record<string, unknown>
  return { ok: !!r?.ok, status: r?.status ?? 0, error: typeof d.error === "string" ? d.error : "That didn't go through. Try again.", data: d }
}

export function Popup({ title, icon, busy, onClose, children, footer }: { title: string; icon?: React.ReactNode; busy?: boolean; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [busy, onClose])
  return typeof document === "undefined" ? null : createPortal(
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose() }}>
      <div className="g-modal wsh-modal" role="dialog" aria-modal="true" aria-label={title}>
        <div className="g-modal-header">
          <div className="g-modal-title" style={{ display: "flex", alignItems: "center", gap: 8 }}>{icon}{title}</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" aria-label="Close" disabled={busy} onClick={onClose}><X size={15} /></button>
        </div>
        <div className="g-modal-body wsh-body">{children}</div>
        <div className="g-modal-footer"><button type="button" className="g-btn g-btn-ghost g-btn-sm" style={{ marginRight: "auto" }} disabled={busy} onClick={onClose}>Close</button>{footer}</div>
      </div>
    </div>, document.body)
}
