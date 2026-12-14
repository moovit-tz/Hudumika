"use client"

/**
 * Row "⋯" menu on the job cards list. The menu renders in a portal with fixed positioning so the
 * table's scroll container can't clip it, flips upward near the bottom of the screen, and uses the
 * theme tokens (Classic and Atmosphere, light and dark). Cancelling asks in an in-app popup.
 */
import { useState, useRef, useEffect, useLayoutEffect } from "react"
import { createPortal } from "react-dom"
import Link from "next/link"
import { MoreHorizontal, Eye, Edit, FileText, Receipt, XCircle, AlertTriangle } from "lucide-react"
import "./job-card-list-actions.css"

const MENU_W = 210
const MENU_H = 214

export function JobCardActions({ jobId, jobNumber, status, onCancelled }: {
  jobId: string; jobNumber: string; status?: string; onCancelled?: (id: string) => void
}) {
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const open = pos !== null

  function place() {
    const r = btnRef.current?.getBoundingClientRect()
    if (!r) return
    const below = r.bottom + 4 + MENU_H <= window.innerHeight - 8
    setPos({
      top: below ? r.bottom + 4 : Math.max(8, r.top - 4 - MENU_H),
      left: Math.min(Math.max(8, r.right - MENU_W), window.innerWidth - MENU_W - 8),
    })
  }

  useLayoutEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      const t = e.target as Node
      if (menuRef.current?.contains(t) || btnRef.current?.contains(t)) return
      setPos(null)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") { setPos(null); btnRef.current?.focus() } }
    const onScroll = () => setPos(null)
    document.addEventListener("mousedown", close)
    document.addEventListener("keydown", onKey)
    window.addEventListener("scroll", onScroll, true)
    window.addEventListener("resize", onScroll)
    menuRef.current?.querySelector<HTMLElement>("a, button")?.focus()
    return () => {
      document.removeEventListener("mousedown", close)
      document.removeEventListener("keydown", onKey)
      window.removeEventListener("scroll", onScroll, true)
      window.removeEventListener("resize", onScroll)
    }
  }, [open])

  useEffect(() => {
    if (!confirming) return
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) setConfirming(false) }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [confirming, busy])

  async function cancelJob() {
    setBusy(true); setError(null)
    try {
      const res = await fetch(`/api/jobcards/${jobId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "cancelled" }),
      })
      if (!res.ok) {
        const b = await res.json().catch(() => ({})) as { error?: string }
        setError(b.error ?? "Could not cancel this job card.")
        return
      }
      onCancelled?.(jobId)
      setConfirming(false)
    } catch {
      setError("Could not reach the server. Try again.")
    } finally {
      setBusy(false)
    }
  }

  const closed = status === "cancelled" || status === "completed" || status === "delivered"
  const links = [
    { label: "View details", icon: Eye, href: `/dashboard/jobcards/${jobId}` },
    { label: "Edit", icon: Edit, href: `/dashboard/jobcards/${jobId}/edit` },
    { label: "Create invoice", icon: Receipt, href: `/dashboard/jobcards/${jobId}` },
    { label: "Create quote", icon: FileText, href: `/dashboard/estimates/new?jobCardId=${jobId}` },
  ]

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="g-btn g-btn-ghost g-btn-sm jca-trigger"
        aria-label={`Actions for job card ${jobNumber}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); if (open) setPos(null); else place() }}
      >
        <MoreHorizontal size={16} />
      </button>

      {open && typeof document !== "undefined" && createPortal(
        <div ref={menuRef} className="jca-menu" role="menu" aria-label={`Job card ${jobNumber}`}
          style={{ top: pos.top, left: pos.left, width: MENU_W }} onClick={e => e.stopPropagation()}>
          {links.map(l => (
            <Link key={l.label} href={l.href} role="menuitem" className="jca-item" onClick={() => setPos(null)}>
              <l.icon size={14} aria-hidden="true" /> {l.label}
            </Link>
          ))}
          <div className="jca-divider" role="separator" />
          <button type="button" role="menuitem" className="jca-item is-danger" disabled={closed}
            title={closed ? "This job card is already closed" : undefined}
            onClick={() => { setPos(null); setError(null); setConfirming(true) }}>
            <XCircle size={14} aria-hidden="true" /> Cancel job card
          </button>
        </div>,
        document.body,
      )}

      {confirming && typeof document !== "undefined" && createPortal(
        <div className="jca-overlay" onMouseDown={() => { if (!busy) setConfirming(false) }} onClick={e => e.stopPropagation()}>
          <div className="jca-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`jca-t-${jobId}`}
            onMouseDown={e => e.stopPropagation()} onClick={e => e.stopPropagation()}>
            <span className="jca-dialog-ic"><AlertTriangle size={18} aria-hidden="true" /></span>
            <h2 id={`jca-t-${jobId}`}>Cancel job card {jobNumber}?</h2>
            <p>The job stops here and can&apos;t be worked on. Its history stays on record.</p>
            {error && <p className="jca-error" role="alert">{error}</p>}
            <div className="jca-dialog-actions">
              <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => setConfirming(false)}>Keep it</button>
              <button type="button" className="g-btn g-btn-danger g-btn-sm" disabled={busy} onClick={cancelJob} autoFocus>
                {busy ? "Cancelling…" : "Cancel job card"}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
