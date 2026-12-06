"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { ChevronRight, Home } from "lucide-react"
import { WORKSPACES, workspaceFor } from "@/lib/workspaces"

export function Header({ title }: { title?: string }) {
  const path = usePathname()
  if (!title || path === "/dashboard") return null
  const ws = WORKSPACES[workspaceFor(path)]

  return (
    <div className="vx-breadcrumb-bar">
      <nav className="vx-breadcrumb" aria-label="Breadcrumb">
        <Link href="/dashboard" className="vx-crumb-link">
          <Home size={13} aria-hidden="true" />
          <span>Gereji</span>
        </Link>
        <ChevronRight size={13} className="vx-crumb-sep" aria-hidden="true" />
        <Link href={ws.href} className="vx-crumb-link">{ws.label}</Link>
        <ChevronRight size={13} className="vx-crumb-sep" aria-hidden="true" />
        <span className="vx-crumb-current">{title}</span>
      </nav>
    </div>
  )
}
