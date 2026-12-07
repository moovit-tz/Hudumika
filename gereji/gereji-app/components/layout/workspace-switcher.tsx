"use client"
import { useState, useRef, useEffect } from "react"
import { usePathname, useRouter } from "next/navigation"
import { useSession } from "next-auth/react"
import { Wrench, ShoppingBag, Banknote, Shield, ShieldCheck, Plane, ChevronDown, Check } from "lucide-react"
import { useModules } from "@/lib/module-context"
import { can } from "@/lib/permissions"
import { WORKSPACES, workspaceFor, moduleOn, type WorkspaceId } from "@/lib/workspaces"
import { useI18n } from "@/lib/i18n"
import type { LucideIcon } from "lucide-react"

type Workspace = {
  id:    string
  label: string
  href:  string
  Icon:  LucideIcon
  color: string
}

export function WorkspaceSwitcher({ compact = false, onSelect }: { compact?: boolean; onSelect?: () => void } = {}) {
  const path    = usePathname()
  const router  = useRouter()
  const modules = useModules()
  const { data: session } = useSession()
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  const role        = session?.user?.role ?? "mechanic"
  const canSeeAdmin = can(role, "view:billing") || can(role, "view:settings")

  const STYLE: Record<WorkspaceId, { Icon: LucideIcon; color: string }> = {
    gms: { Icon: Wrench, color: "blue" }, marketplace: { Icon: ShoppingBag, color: "green" }, finance: { Icon: Banknote, color: "amber" },
    insurance: { Icon: Shield, color: "purple" }, anga: { Icon: Plane, color: "cyan" }, admin: { Icon: ShieldCheck, color: "slate" },
  }
  const ORDER: WorkspaceId[] = ["gms", "marketplace", "finance", "insurance", "anga", "admin"]
  const workspaces: Workspace[] = ORDER
    .filter(id => moduleOn(id, modules) && (id !== "admin" || canSeeAdmin))
    .map(id => ({
      id, label: t(`ws.${id}`), ...STYLE[id],
      // Administration opens on the first page this role may see.
      href: id === "admin" && !can(role, "view:settings") ? "/dashboard/billing" : WORKSPACES[id].href,
    }))

  const currentId = workspaceFor(path)

  const active = workspaces.find(w => w.id === currentId) ?? workspaces[0]

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  if (workspaces.length <= 1 || path === "/dashboard") return null

  return (
    <div className={`ws-drop${compact ? " ws-drop-compact" : ""}`} ref={ref}>
      <button
        type="button"
        className="ws-drop-btn"
        onClick={() => setOpen(v => !v)}
        aria-haspopup="listbox"
        aria-expanded={open ? "true" : "false"}
        aria-label={`Current workspace: ${active.label}`}
        title={compact ? active.label : undefined}
      >
        <span className={`ws-drop-icon ws-ic-${active.color}`}>
          <active.Icon size={17} />
        </span>
        {!compact && <span className="ws-drop-label">{active.label}</span>}
        {!compact && <ChevronDown size={16} className={`ws-drop-chevron${open ? " ws-drop-chevron-open" : ""}`} />}
      </button>

      {open && (
        <div className="ws-drop-menu" role="listbox" aria-label="Switch workspace">
          {workspaces.map(ws => {
            const isCurrent = ws.id === currentId
            return (
              <button
                key={ws.id}
                type="button"
                role="option"
                aria-selected={isCurrent ? "true" : "false"}
                className={`ws-drop-item${isCurrent ? " ws-drop-item-active" : ""}`}
                onClick={() => { setOpen(false); onSelect?.(); router.push(ws.href) }}
              >
                <span className={`ws-drop-item-icon ws-ic-${ws.color}`}>
                  <ws.Icon size={14} />
                </span>
                <span className="ws-drop-item-label">{ws.label}</span>
                {isCurrent && <Check size={13} className="ws-drop-item-check" />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
