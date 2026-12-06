"use client"

import { useState, useRef, useEffect } from "react"
import { useRouter } from "next/navigation"
import { MoreHorizontal, Eye, Edit, FileText, Receipt, XCircle } from "lucide-react"

export function JobCardActions({ jobId, jobNumber }: { jobId: string; jobNumber: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  const router = useRouter()

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  async function handleCancel() {
    if (!confirm(`Cancel job card ${jobNumber}?`)) return
    const res = await fetch(`/api/jobcards/${jobId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "cancelled" }),
    })
    if (!res.ok) alert(await res.json().then((b: { error?: string }) => b.error ?? "Could not cancel this job card.").catch(() => "Could not cancel this job card."))
    router.refresh()
  }

  const actions = [
    { label: "View Details", icon: Eye, href: `/dashboard/jobcards/${jobId}` },
    { label: "Edit", icon: Edit, href: `/dashboard/jobcards/${jobId}/edit` },
    { label: "Create Invoice", icon: Receipt, href: `/dashboard/jobcards/${jobId}` },
    { label: "Create Quote", icon: FileText, href: `/dashboard/invoices/new?jobCardId=${jobId}&type=quote` },
    { divider: true },
    { label: "Cancel Job Card", icon: XCircle, danger: true, action: handleCancel },
  ]

  return (
    <div ref={ref} style={{ position: "relative" }}>
      <button
        type="button"
        className="g-btn g-btn-ghost g-btn-sm"
        style={{ padding: "4px 8px" }}
        onClick={(e) => { e.stopPropagation(); setOpen(!open) }}
      >
        <MoreHorizontal size={16} />
      </button>

      {open && (
        <div style={{ position: "absolute", right: 0, top: "100%", marginTop: 4, background: "white", borderRadius: 8, boxShadow: "0 8px 24px rgba(0,0,0,0.12), 0 0 0 1px rgba(0,0,0,0.06)", zIndex: 100, minWidth: 200, overflow: "hidden" }}>
          {actions.map((action, i) => {
            if ("divider" in action && action.divider) {
              return <div key={i} style={{ height: 1, background: "rgba(0,0,0,0.06)", margin: "4px 0" }} />
            }
            const Icon = action.icon!
            const content = (
              <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "9px 14px", fontSize: 13, color: action.danger ? "#dc2626" : "var(--g-text)", cursor: "pointer", transition: "background 0.1s" }}
                onMouseEnter={e => (e.currentTarget.style.background = action.danger ? "#fef2f2" : "var(--g-bg)")}
                onMouseLeave={e => (e.currentTarget.style.background = "transparent")}
              >
                <Icon size={14} style={{ color: action.danger ? "#dc2626" : "var(--g-text-muted)" }} />
                {action.label}
              </div>
            )
            if ("href" in action && action.href) {
              return <a key={i} href={action.href} style={{ textDecoration: "none" }} onClick={() => setOpen(false)}>{content}</a>
            }
            return (
              <div key={i} role="button" tabIndex={0} onClick={() => { setOpen(false); action.action?.() }}>
                {content}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
