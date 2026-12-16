"use client"

import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react"
import Link from "next/link"
import { usePathname } from "next/navigation"
import { ChevronRight, Home, Search } from "lucide-react"
import { useModules } from "@/lib/module-context"
import { useSession } from "next-auth/react"
import { isPortalRole, workspaceHref, workspaceFor } from "@/lib/workspaces"
import { useI18n } from "@/lib/i18n"
import { showsIndustry } from "@/lib/units"
import { IndustrySelect } from "@/components/industry/industry-select"

export type PageBannerProps = {
  title: string
  crumb?: string
  subtitle?: string
  badge?: string
  actions?: ReactNode
  hideSearch?: boolean
}

function splitTitle(title: string): [string, string] {
  const parts = title.trim().split(/\s+/)
  if (parts.length <= 1) return ["", title.trim()]
  const last = parts.pop()!
  return [parts.join(" ") + " ", last]
}

export function openGulaxSearch() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("gulax:open-search"))
  }
}

/**
 * Pages draw their own header row (.jc-page-head / .g-page-header) and the theme
 * pulls it up over this banner with a fixed negative margin. That only lines up
 * for one banner height; skins with a larger title (Atmosphere) make the banner
 * taller and the buttons sit low. Measure both and shift the docked row so its
 * centre matches the banner's centre, whatever the skin, font or title length.
 */
function useDockedActionsCentred(bannerRef: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const banner = bannerRef.current
    const main = banner?.closest(".vx-breadcrumb-bar")?.nextElementSibling as HTMLElement | null
    if (!banner || !main) return
    const docked = window.matchMedia("(min-width: 641px)")
    let frame = 0
    let watched: HTMLElement | null = null
    const measure = () => {
      frame = 0
      const head = main.querySelector<HTMLElement>(".jc-page-head, .g-page-header")
      if (!head) return
      if (head !== watched) { if (watched) resize.unobserve(watched); resize.observe(head); watched = head }
      if (!docked.matches) { head.style.removeProperty("--vx-dock-dy"); return }
      // Every visible docked control (back links sit outside the actions row).
      const rects = [...head.querySelectorAll<HTMLElement>("a, button, .g-badge")]
        .map(el => el.getBoundingClientRect())
        .filter(rect => rect.width > 0 && rect.height > 0)
      if (!rects.length) return
      const r = { top: Math.min(...rects.map(q => q.top)), height: 0 }
      r.height = Math.max(...rects.map(q => q.bottom)) - r.top
      const b = banner.getBoundingClientRect()
      const current = parseFloat(head.style.getPropertyValue("--vx-dock-dy")) || 0
      const next = Math.round(current + (b.top + b.height / 2) - (r.top + r.height / 2))
      if (next !== current) head.style.setProperty("--vx-dock-dy", `${next}px`)
    }
    const schedule = () => { if (!frame) frame = requestAnimationFrame(measure) }
    const resize = new ResizeObserver(schedule)
    resize.observe(banner)
    // Client pages often render their header row after this banner mounts.
    const mutations = new MutationObserver(schedule)
    mutations.observe(main, { childList: true, subtree: true })
    docked.addEventListener("change", schedule)
    window.addEventListener("resize", schedule)
    document.fonts?.ready.then(schedule)
    schedule()
    return () => {
      if (frame) cancelAnimationFrame(frame)
      resize.disconnect(); mutations.disconnect()
      docked.removeEventListener("change", schedule)
      window.removeEventListener("resize", schedule)
    }
  }, [bannerRef])
}

/** Gulax › workspace › current page. Shared by the page banner and pages that draw their own head card. */
export function PageCrumbs({ current, className = "" }: { current: string; className?: string }) {
  const path = usePathname()
  const { t } = useI18n()
  const { data: session } = useSession()
  const role = session?.user?.role ?? "mechanic"
  const modules = useModules()
  const context = workspaceFor(path, modules, role)
  const wsId = context === "anga" ? "gms" : context

  return (
    <nav className={`vx-breadcrumb vx-banner-crumbs ${className}`.trim()} aria-label="Breadcrumb">
      <Link href="/dashboard" className="vx-crumb-link">
        <Home size={12} aria-hidden="true" />
        <span>Gulax</span>
      </Link>
      <ChevronRight size={12} className="vx-crumb-sep" aria-hidden="true" />
      <Link href={workspaceHref(wsId, role, modules.business)} className="vx-crumb-link">{t(`ws.${wsId}`)}</Link>
      <ChevronRight size={12} className="vx-crumb-sep" aria-hidden="true" />
      <span className="vx-crumb-current" aria-current="page">{current}</span>
    </nav>
  )
}

export function PageBanner({ title, crumb, badge, actions, hideSearch }: PageBannerProps) {
  const role = useSession().data?.user?.role ?? ""
  const [lead, accent] = splitTitle(title)
  const bannerRef = useRef<HTMLElement>(null)
  const path = usePathname()
  useDockedActionsCentred(bannerRef)

  return (
    <section ref={bannerRef} className="vx-page-banner" aria-label={title}>
      <div className="vx-page-banner-dots" aria-hidden="true" />
      <div className="vx-page-banner-left">
        <div className="vx-banner-title-row">
          <h1 className="vx-banner-title">
            {lead}
            <span className="jc-page-title-accent">{accent}</span>
            <span>.</span>
          </h1>
          {badge && <span className="vx-banner-badge">{badge}</span>}
        </div>

        <PageCrumbs current={crumb ?? title} />
      </div>

      <div className="vx-page-banner-actions">
        {!isPortalRole(role) && showsIndustry(path) && <IndustrySelect />}
        {!hideSearch && !isPortalRole(role) && (
          <button
            type="button"
            className="vx-banner-search-btn"
            onClick={openGulaxSearch}
            aria-label="Open search"
            title="Search (⌘K or ⌘/)"
          >
            <Search size={15} aria-hidden="true" />
            <span className="vx-banner-search-lbl">Search</span>
          </button>
        )}
        {actions}
      </div>
    </section>
  )
}

export function Header({ title, subtitle, badge, actions }: {
  title?: string
  subtitle?: string
  badge?: string
  actions?: ReactNode
}) {
  const path = usePathname()
  useEffect(() => {
    if (title && path !== "/dashboard" && typeof document !== "undefined") {
      document.title = `${title} | Gulax`
    }
  }, [title, path])
  if (!title || path === "/dashboard") return null

  return (
    <div className="vx-breadcrumb-bar">
      <PageBanner title={title} subtitle={subtitle} badge={badge} actions={actions} />
    </div>
  )
}
