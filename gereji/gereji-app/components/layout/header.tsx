"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { ChevronRight, Home } from "lucide-react"
import { WORKSPACES, workspaceFor } from "@/lib/workspaces"
import { useI18n } from "@/lib/i18n"

export function Header({ title }: { title?: string }) {
  const path = usePathname()
  const { t } = useI18n()
  if (!title || path === "/dashboard") return null
  const wsId = workspaceFor(path)
  const ws = WORKSPACES[wsId]

  return (
    <div className="vx-breadcrumb-bar">
      <nav className="vx-breadcrumb" aria-label="Breadcrumb">
        <Link href="/dashboard" className="vx-crumb-link">
          <Home size={13} aria-hidden="true" />
          <span>Gereji</span>
        </Link>
        <ChevronRight size={13} className="vx-crumb-sep" aria-hidden="true" />
        <Link href={ws.href} className="vx-crumb-link">{t(`ws.${wsId}`)}</Link>
        <ChevronRight size={13} className="vx-crumb-sep" aria-hidden="true" />
        <span className="vx-crumb-current">{title}</span>
      </nav>
    </div>
  )
}
