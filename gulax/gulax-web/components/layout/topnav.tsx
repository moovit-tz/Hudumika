"use client"

import { useState, useEffect, useRef, type CSSProperties } from "react"
import Link from "next/link"
import Image from "next/image"
import { usePathname } from "next/navigation"
import { useSession, signIn, signOut } from "next-auth/react"
import { can, type Permission } from "@/lib/permissions"
import { useModules } from "@/lib/module-context"
import { useIndustry } from "@/lib/industry-context"
import { WorkspaceSwitcher } from "./workspace-switcher"
import { useI18n } from "@/lib/i18n"
import { LANG_OPTIONS } from "@/lib/i18n-dict"
import { workspaceFor, moduleOn, isPortalRole, type ModuleFlags, type WorkspaceId } from "@/lib/workspaces"
import {
  LayoutDashboard, ClipboardList, Car, UserCircle,
  Receipt, Package, TrendingUp, Store, Users,
  CreditCard, Settings, ShoppingBag, ShoppingCart, Tag, FileText, BookOpen,
  Shield, Banknote, AlertTriangle, Calculator, Plane, Truck, AlertOctagon,
  Boxes, MapPin, PackageCheck, ChevronLeft, ChevronDown, Menu, X,
  User, Lock, Building2, LogOut, ShieldCheck, KeyRound, ArrowLeftRight, Wrench,
  Maximize, Minimize, Moon, Sun, Bell, Check, CheckCheck, Palette, CalendarCheck, Droplets, Wallet,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import {
  applyFont, applySkin, FONT_EVENT, HEADING_FONT_OPTIONS, resolveFont, resolveSkin,
  setDeviceFont, setDeviceSkin, SKIN_EVENT, type HeadingFont, type Skin,
} from "@/lib/skin"

const SKIN_OPTIONS: Array<{ id: Skin; label: string; sub: string; swatch: string }> = [
  { id: "classic",    label: "Gulax Classic", sub: "Warm ivory & gold glass",     swatch: "linear-gradient(135deg,#fffdf5,#ff9900)" },
  { id: "atmosphere", label: "Atmosphere",     sub: "Tactile chalk & tangerine",   swatch: "linear-gradient(135deg,#eef2f6,#ff6a1f)" },
]

type NavItem = {
  href:        string
  label:       string
  Icon:        LucideIcon
  exact:       boolean
  permission?: Permission
}
type NavSection = { title?: string; items: NavItem[] }
type Modules    = ModuleFlags
type Workspace  = WorkspaceId

function filterItems(items: NavItem[], role: string): NavItem[] {
  return items.filter(i => !i.permission || can(role, i.permission))
}

function buildSections(modules: Modules, role: string, workspace: Workspace): NavSection[] {
  const business = modules.business ?? "garage"
  const shop = business === "parts" || business === "dealer"

  if (workspace === "admin") {
    return [
      { title: "nav.setup", items: filterItems([
        { href: "/dashboard/settings", label: "Settings", Icon: Settings, exact: true, permission: "view:settings" },
        { href: "/dashboard/settings/integrations", label: "Apps & Integrations", Icon: Boxes, exact: false, permission: "view:settings" },
        ...(business === "garage" ? [{ href: "/dashboard/industries", label: "nav.industries", Icon: Building2, exact: false, permission: "view:settings" as Permission }] : []),
        { href: "/dashboard/settings/locations", label: "Locations", Icon: MapPin, exact: false, permission: "view:settings" },
      ], role) },
      { title: "nav.peopleBilling", items: filterItems([
        { href: "/dashboard/team", label: "Team", Icon: Users, exact: false, permission: "view:team" },
        { href: "/dashboard/business-apps", label: "nav.businessApps", Icon: Wallet, exact: false, permission: "view:team" },
        { href: "/dashboard/billing", label: "Billing", Icon: CreditCard, exact: false, permission: "view:billing" },
        ...(role === "super_admin" ? [{ href: "/dashboard/admin", label: "Platform", Icon: ShieldCheck, exact: true }] : []),
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  if (workspace === "marketplace") {
    return [
      { title: "nav.sales", items: filterItems([
        { href: "/dashboard/store", label: "Overview", Icon: ShoppingBag, exact: true, permission: "view:marketplace" },
        { href: "/dashboard/marketplace", label: "nav.storefront", Icon: Store, exact: false, permission: "view:marketplace" },
        { href: "/dashboard/store/pos", label: "POS", Icon: CreditCard, exact: false, permission: "view:marketplace" },
        { href: "/dashboard/store/orders", label: "Orders", Icon: ShoppingCart, exact: false, permission: "view:marketplace" },
      ], role) },
      { title: "nav.catalogStock", items: filterItems([
        { href: "/dashboard/store/products", label: "Products", Icon: Package, exact: false, permission: "view:marketplace" },
        { href: "/dashboard/store/categories", label: "Categories", Icon: Tag, exact: false, permission: "manage:marketplace" },
        { href: "/dashboard/transfers", label: "Transfers", Icon: ArrowLeftRight, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/suppliers", label: "Suppliers", Icon: Truck, exact: false, permission: "view:dashboard" },
      ], role) },
      { title: "nav.rentals", items: filterItems([
        { href: "/dashboard/hire", label: "Hire", Icon: KeyRound, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/hire/rates", label: "nav.hireRates", Icon: Tag, exact: false, permission: "view:dashboard" },
      ], role) },
      // A garage has these under Service Operations.
      ...(shop ? [{ title: "nav.billingReports", items: filterItems([
        { href: "/dashboard/customers", label: "Customers", Icon: UserCircle, exact: false, permission: "view:customers" },
        { href: "/dashboard/estimates", label: "nav.quotes", Icon: FileText, exact: false, permission: "view:invoices" },
        { href: "/dashboard/invoices", label: "Invoices", Icon: Receipt, exact: false, permission: "view:invoices" },
        { href: "/dashboard/analytics", label: "Analytics", Icon: TrendingUp, exact: false, permission: "view:analytics" },
      ], role) }] : []),
    ].filter(s => s.items.length > 0)
  }

  // Two sides of one marketplace: lenders and insurers run desks, everyone else shops there.
  if (workspace === "finance") {
    const lends = business === "finance" || business === "dealer"
    return [
      { title: "nav.funding", items: filterItems([
        ...(business === "finance" ? [] : [{ href: "/dashboard/store/finance/market", label: "nav.financeMarket", Icon: Store, exact: false, permission: "view:finance" as Permission }]),
        ...(lends ? [
          { href: "/dashboard/store/finance/market/lender", label: business === "dealer" ? "nav.dealerCredit" : "nav.lenderDesk", Icon: Banknote, exact: false, permission: "manage:finance" as Permission },
          { href: "/dashboard/store/finance", label: "nav.loanBook", Icon: BookOpen, exact: true, permission: "view:finance" as Permission },
          { href: "/dashboard/store/finance/loans", label: "nav.loans", Icon: FileText, exact: false, permission: "manage:finance" as Permission },
        ] : []),
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  if (workspace === "insurance") {
    return [
      { title: "nav.coverage", items: filterItems(business === "insurance" ? [
        { href: "/dashboard/insurance/market/insurer", label: "nav.insurerDesk", Icon: ShieldCheck, exact: false, permission: "view:insurance" },
        { href: "/dashboard/insurance/policies", label: "Policies", Icon: FileText, exact: false, permission: "view:insurance" },
        { href: "/dashboard/insurance/claims", label: "Claims", Icon: AlertTriangle, exact: false, permission: "view:insurance" },
        { href: "/dashboard/insurance/market/reports", label: "nav.marketReports", Icon: TrendingUp, exact: false, permission: "view:insurance" },
      ] : [
        { href: "/dashboard/insurance/market", label: "nav.coverMarket", Icon: Shield, exact: false, permission: "view:insurance" },
        ...(business === "garage" ? [{ href: "/dashboard/insurance/claims", label: "nav.repairClaims", Icon: AlertTriangle, exact: false, permission: "view:insurance" as Permission }] : []),
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  if (isPortalRole(role)) return [{ title: "nav.assetCare", items: [
    { href: "/dashboard/customer-portal", label: "Service Cards", Icon: FileText, exact: false },
  ] }]
  const sharedStockInService = modules.marketplace === false || !can(role, "view:marketplace")
  return [
      { title: "nav.serviceDesk", items: filterItems([
        // The technician's own work: only for the people who do the work.
        ...(role === "mechanic" || role === "independent_fundi"
          ? [{ href: "/dashboard/fundi", label: "nav.fundiDesk", Icon: Wrench, exact: false, permission: "view:dashboard" as const }]
          : []),
        { href: "/dashboard/gms", label: "GMS Board", Icon: LayoutDashboard, exact: true, permission: "view:dashboard" },
        { href: "/dashboard/jobcards", label: "Job Cards", Icon: ClipboardList, exact: false, permission: "view:jobcards" },
        { href: "/dashboard/bookings", label: "nav.bookings", Icon: CalendarCheck, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/services", label: "nav.services", Icon: Tag, exact: false, permission: "view:dashboard" },
        ...(modules.yard !== false ? [{ href: "/dashboard/yard", label: "nav.yardParking", Icon: MapPin, exact: false, permission: "view:dashboard" as Permission }] : []),
        ...(modules.wash !== false ? [{ href: "/dashboard/yard/wash", label: "nav.washBays", Icon: Droplets, exact: false, permission: "view:dashboard" as Permission }] : []),
      ], role) },
      { title: "nav.assetCare", items: filterItems([
        { href: "/dashboard/customers", label: "Customers", Icon: UserCircle, exact: false, permission: "view:customers" },
        { href: "/dashboard/vehicles", label: "Customer Vehicles", Icon: Car, exact: false, permission: "view:vehicles" },
        { href: "/dashboard/assets", label: "Fleet & Equipment", Icon: Shield, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/customer-portal", label: "Service Cards", Icon: FileText, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/reminders", label: "Reminders", Icon: AlertTriangle, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/warranty", label: "Warranty", Icon: ShieldCheck, exact: false, permission: "view:jobcards" },
        { href: "/dashboard/recalls", label: "Recalls", Icon: AlertOctagon, exact: false, permission: "view:dashboard" },
      ], role) },
      { title: "nav.workshopStock", items: filterItems([
        { href: "/dashboard/parts", label: "Parts Stock", Icon: Package, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/catalogue", label: "Catalogue", Icon: BookOpen, exact: false, permission: "view:dashboard" },
        ...(modules.anga !== false ? [{ href: "/dashboard/anga", label: "nav.aviation", Icon: Plane, exact: false, permission: "view:anga" as Permission }] : []),
        ...(sharedStockInService ? [
          { href: "/dashboard/transfers", label: "Transfers", Icon: ArrowLeftRight, exact: false, permission: "view:dashboard" as Permission },
          { href: "/dashboard/suppliers", label: "Suppliers", Icon: Truck, exact: false, permission: "view:dashboard" as Permission },
          { href: "/dashboard/hire", label: "Hire", Icon: KeyRound, exact: false, permission: "view:dashboard" as Permission },
        ] : []),
      ], role) },
      { title: "nav.billingReports", items: filterItems([
        { href: "/dashboard/estimates", label: "Estimates", Icon: FileText, exact: false, permission: "view:invoices" },
        { href: "/dashboard/invoices", label: "Invoices", Icon: Receipt, exact: false, permission: "view:invoices" },
        { href: "/dashboard/calculator", label: "Calculator", Icon: Calculator, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/reports/tco", label: "Running Costs & Fuel", Icon: TrendingUp, exact: false, permission: "view:dashboard" },
        { href: "/dashboard/analytics", label: "Analytics", Icon: TrendingUp, exact: false, permission: "view:analytics" },
      ], role) },
  ].filter(s => s.items.length > 0)
}

const NAV_I18N: Record<string, string> = {
  "Workshop": "nav.workshop", "Catalogue & Lifecycle": "nav.catalogueLifecycle", "Finance & Insights": "nav.financeInsights",
  "GMS Board": "nav.gmsBoard", "Job Cards": "nav.jobCards", "Bookings": "nav.bookings", "Services & Pricing": "nav.services", "Customer Vehicles": "nav.vehicles", "Yard & Parking": "nav.yardParking", "Wash Bays": "nav.washBays",
  "Customers": "nav.customers", "Catalogue": "nav.catalogue", "Diagrams": "nav.diagrams", "Fleet & Equipment": "nav.passports",
  "Parts Stock": "nav.partsStock", "Calculator": "nav.calculator", "Marketplace": "nav.marketplace",
  "Estimates": "nav.estimates", "Invoices": "nav.invoices", "Running Costs & Fuel": "nav.tcoFuel", "Analytics": "nav.analytics",
  "Overview": "nav.overview", "Products": "nav.products", "Categories": "nav.categories", "Orders": "nav.orders",
  "Policies": "nav.policies", "Claims": "nav.claims", "Get Quote": "nav.getQuote", "Insurers": "nav.insurers",
  "Applications": "nav.applications", "Billing": "nav.billing", "Settings": "nav.settings", "Team": "nav.team",
  "AOG Desk": "nav.aogDesk", "RFQs": "nav.rfqs", "Quotes": "nav.quotes", "Receiving": "nav.receiving",
  "Inventory": "nav.inventory", "Locations": "nav.locations", "Suppliers": "nav.suppliers",
}

// Legal-entity noise that eats sidebar width without identifying the workshop.
const NAME_NOISE = /\b(limited|ltd|plc|llc|inc|co|company|corporation|corp|group|holdings|enterprises?|tanzania|kenya|uganda)\b\.?/gi
const BRAND_MAX = 16

/** Sidebar-sized form of the Hudumika workspace name; the full name stays in the tooltip. */
function shortBrandName(name: string): string {
  const full = name.trim().replace(/\s+/g, " ")
  if (full.length <= BRAND_MAX) return full
  const trimmed = full.replace(NAME_NOISE, "").replace(/[\s,&.-]+$/g, "").replace(/\s+/g, " ").trim()
  if (trimmed && trimmed.length <= BRAND_MAX) return trimmed
  const words = (trimmed || full).split(" ")
  // Drop trailing words until it fits; a single over-long word is ellipsed by CSS.
  let out = words[0]
  for (const w of words.slice(1)) {
    if ((out + " " + w).length > BRAND_MAX) break
    out += " " + w
  }
  return out
}

type TopNavProps = { iconUrl?: string | null; logoUrl?: string | null; companyName?: string | null }

export function TopNav({ iconUrl, logoUrl, companyName }: TopNavProps = {}) {
  const brandFull  = companyName?.trim() || "Gulax"
  const brandShort = shortBrandName(brandFull)
  const [logoFailed, setLogoFailed] = useState(false)
  // Prefer the square favicon / logo icon inside the square sidebar tile instead of squeezing a wide wordmark.
  const badgeSrc   = iconUrl || null
  const showLogo   = !!badgeSrc && !logoFailed
  const path    = usePathname()
  const modules = useModules()
  const { data: session } = useSession()
  const { lang, setLang, t } = useI18n()
  // "Customer vehicles" is wrong for an aircon or generator workshop, so the label follows what it services.
  const { words } = useIndustry()
  const tr = (label: string) => label === "Customer Vehicles" && words.many !== "vehicles"
    ? (lang === "en" ? `Customer ${words.many}` : t("nav.customerUnits")) : (label.startsWith("nav.") ? t(label) : NAV_I18N[label] ? t(NAV_I18N[label]) : label)
  const role      = session?.user?.role ?? "mechanic"
  const workspace = workspaceFor(path, modules, role)
  const sections  = moduleOn(workspace, modules) ? buildSections(modules, role, workspace) : []

  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [langOpen, setLangOpen] = useState(false)
  const [notiOpen, setNotiOpen] = useState(false)
  const [skinOpen, setSkinOpen] = useState(false)
  const [skin, setSkin] = useState<Skin>("classic")
  const [headingFont, setHeadingFont] = useState<HeadingFont>("geist")
  const [theme, setTheme] = useState<"light" | "dark">("light")
  const [isFs, setFs] = useState(false)
  const [notifs, setNotifs] = useState<Array<{ id: string; title: string; body: string | null; link: string | null; isRead: boolean }>>([])
  const profileRef = useRef<HTMLDivElement>(null)
  const toolsRef = useRef<HTMLDivElement>(null)
  // Single-accordion open group key so the sidebar stays compact and never scrolls
  const [manualGroup, setManualGroup] = useState<string | null>(null)

  useEffect(() => {
    const savedTheme = (localStorage.getItem("theme") ?? "light") as "light" | "dark"
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(savedTheme)
    document.documentElement.setAttribute("data-theme", savedTheme)
    // Root ThemeInit can run before this layout's <style data-gulax-skin> exists
    // (e.g. client navigation from /login), so resolve the skin again here.
    const initialSkin = resolveSkin()
    setSkin(initialSkin)
    applySkin(initialSkin)
    const initialFont = resolveFont()
    setHeadingFont(initialFont)
    applyFont(initialFont)
    const onFont = (e: Event) => setHeadingFont((e as CustomEvent<HeadingFont>).detail)
    window.addEventListener(FONT_EVENT, onFont)
    const onSkin = (e: Event) => setSkin((e as CustomEvent<Skin>).detail)
    window.addEventListener(SKIN_EVENT, onSkin)
    const onFs = () => setFs(!!document.fullscreenElement)
    document.addEventListener("fullscreenchange", onFs)
    return () => {
      document.removeEventListener("fullscreenchange", onFs)
      window.removeEventListener(SKIN_EVENT, onSkin)
      window.removeEventListener(FONT_EVENT, onFont)
    }
  }, [])

  useEffect(() => {
    let gone = false
    fetch("/api/notifications")
      .then(r => (r.ok ? r.json() : { notifications: [] }))
      .then(d => { if (!gone) setNotifs(d.notifications ?? []) })
      .catch(() => {})
    return () => { gone = true }
  }, [notiOpen, path])

  function toggleTheme() {
    const next = theme === "light" ? "dark" : "light"
    setTheme(next)
    document.documentElement.setAttribute("data-theme", next)
    try { localStorage.setItem("theme", next) } catch {}
  }

  function toggleFs() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.()
    else document.exitFullscreen?.()
  }

  async function markAllRead() {
    setNotifs(prev => prev.map(n => ({ ...n, isRead: true })))
    await fetch("/api/notifications", { method: "PATCH" }).catch(() => {})
  }

  const unreadCount = notifs.filter(n => !n.isRead).length
  const currentLang = LANG_OPTIONS.find(l => l.code === lang) ?? LANG_OPTIONS[0]

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false)
      if (toolsRef.current && !toolsRef.current.contains(e.target as Node)) {
        setLangOpen(false)
        setNotiOpen(false)
        setSkinOpen(false)
      }
    }
    document.addEventListener("mousedown", onDocClick)
    return () => document.removeEventListener("mousedown", onDocClick)
  }, [])

  const initials = session?.user?.name
    ? session.user.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)
    : "G"

  useEffect(() => {
    // No saved choice yet: Atmosphere opens as the labelled key rail, Classic expanded.
    const stored = typeof window !== "undefined" ? localStorage.getItem("gulax-sb-collapsed") : null
    const saved = stored === null ? resolveSkin() === "atmosphere" : stored === "true"
    // Read after hydration: the server can't see localStorage.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCollapsed(saved)
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault()
        setCollapsed(prev => {
          const next = !prev
          try { localStorage.setItem("gulax-sb-collapsed", String(next)) } catch {}
          return next
        })
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  useEffect(() => {
    const isHome = path === "/dashboard"
    document.documentElement.setAttribute("data-vx-has-sidebar", isHome ? "false" : "true")
    document.documentElement.setAttribute("data-vx-sidebar-collapsed", collapsed ? "true" : "false")
    return () => {
      document.documentElement.removeAttribute("data-vx-has-sidebar")
    }
  }, [path, collapsed])

  function toggleCollapse() {
    setCollapsed(prev => {
      const next = !prev
      try { localStorage.setItem("gulax-sb-collapsed", String(next)) } catch {}
      return next
    })
  }

  // Determine which single section should be open by default (whichever holds the active route, else first)
  const matches = sections.flatMap(section => section.items).filter(item =>
    path === item.href || (!item.exact && path.startsWith(item.href + "/")))
  const activeItem = matches.sort((a, b) => b.href.length - a.href.length)[0]
  const activeSectionIdx = Math.max(0, sections.findIndex(section => section.items.includes(activeItem)))

  // Atmosphere's key rail keeps Classic's sections (one open, the rest as keys)
  // so the whole menu fits the page; Classic's icon rail still shows every link.
  const railGroups = collapsed && skin === "atmosphere"

  function isGroupOpen(si: number, groupKey: string): boolean {
    if (collapsed && !railGroups) return true
    if (manualGroup !== null && manualGroup.startsWith(`${workspace}:`)) {
      return manualGroup === groupKey
    }
    return si === activeSectionIdx
  }

  function toggleGroup(si: number, groupKey: string) {
    if (isGroupOpen(si, groupKey)) {
      setManualGroup(`${workspace}:__none__`)
    } else {
      setManualGroup(groupKey)
    }
  }

  if (path === "/dashboard") return null

  return (
    <>
      {/* Mobile / iPad Portrait Floating Menu Button */}
      <button
        type="button"
        className="vx-mobile-menu-btn"
        onClick={() => setMobileOpen(true)}
        aria-label="Open navigation menu"
      >
        <Menu size={20} />
      </button>

      {mobileOpen && (
        <div className="vx-sidebar-backdrop" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      )}

      <aside className={`vx-sidebar${collapsed ? " is-collapsed" : ""}${mobileOpen ? " is-open" : ""}`} aria-label="Workspace navigation">
        <button
          type="button"
          className="vx-sidebar-collapse"
          onClick={toggleCollapse}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
          title={collapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
        >
          <ChevronLeft size={16} style={{ transform: collapsed ? "rotate(180deg)" : "none", transition: "transform 0.2s ease" }} />
        </button>

        {mobileOpen && (
          <button
            type="button"
            className="vx-sidebar-close-mobile"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X size={16} />
          </button>
        )}

        <div className="vx-sb-top-unified">
          <Link href="/dashboard" className="vx-sb-logo-link" title={`${brandFull} · Home`} onClick={() => setMobileOpen(false)}>
            <span className={`vx-brand-mark${showLogo ? " has-logo" : ""}`} aria-hidden="true">
              {showLogo ? (
                // Tenant favicons/icons are served from Hudumika; next/image would need each host allow-listed.
                // eslint-disable-next-line @next/next/no-img-element
                <img src={badgeSrc!} alt="" onError={() => setLogoFailed(true)} />
              ) : (
                <Image src="/gulax-icon.svg" alt="" width={22} height={22} priority unoptimized />
              )}
            </span>
            {!collapsed && <strong className="vx-sb-wordmark">{brandShort}</strong>}
          </Link>
          <div className="vx-sb-switcher">
            <WorkspaceSwitcher compact={collapsed} onSelect={() => setMobileOpen(false)} />
          </div>
        </div>

        <nav className="vx-sb-nav">
          {sections.map((section, si) => {
            const groupKey = `${workspace}:${section.title ?? si}`
            const groupOpen = isGroupOpen(si, groupKey)
            return (
              <div key={groupKey} className={`vx-sb-group${!groupOpen ? " is-group-closed" : " is-group-open"}`}>
                {section.title && (!collapsed || railGroups) && (
                  <button
                    type="button"
                    className={`vx-sb-group-toggle${railGroups ? " is-rail" : ""}`}
                    onClick={() => toggleGroup(si, groupKey)}
                    aria-expanded={groupOpen}
                  >
                    <span>{tr(section.title)}</span>
                    <span className="vx-sb-group-meta">
                      {!groupOpen && <span className="vx-sb-group-count">{section.items.length}</span>}
                      <ChevronDown
                        size={13}
                        className="vx-sb-group-caret"
                        style={{ transform: !groupOpen ? "rotate(-90deg)" : "none" }}
                      />
                    </span>
                  </button>
                )}
                {collapsed && si > 0 && !railGroups && <div className="vx-sb-group-divider" aria-hidden="true" />}
                {groupOpen && (
                  <ul className="vx-sb-list">
                    {section.items.map(item => {
                      const active = item === activeItem
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            className={`vx-sb-link${active ? " active" : ""}`}
                            aria-current={active ? "page" : undefined}
                            data-tooltip={collapsed ? tr(item.label) : undefined}
                            title={collapsed ? tr(item.label) : undefined}
                            onClick={() => setMobileOpen(false)}
                          >
                            <item.Icon size={18} className="vx-sb-ic" aria-hidden="true" />
                            {!collapsed && <span className="vx-sb-label">{tr(item.label)}</span>}
                            {collapsed && <span className="vx-sb-rail-label" aria-hidden="true">{tr(item.label)}</span>}
                          </Link>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )
          })}
        </nav>

        {/* Hudumika User Profile Card inside Sidebar */}
        <div className="vx-sb-profile-wrap" ref={profileRef}>
          <button
            type="button"
            className={`vx-sb-profile-btn${profileOpen ? " is-open" : ""}`}
            onClick={() => setProfileOpen(v => !v)}
            aria-expanded={profileOpen}
            aria-haspopup="menu"
            data-tooltip={collapsed ? (session?.user?.name ?? "Profile") : undefined}
          >
            <span className="vx-sb-avatar">
              {session?.user?.image
                ? <img src={session.user.image} alt={initials} className="g-hdr-avatar-img" />
                : <span>{initials}</span>}
              <span className="vx-sb-status-dot" aria-hidden="true" />
            </span>
            {!collapsed && (
              <>
                <span className="vx-sb-profile-info">
                  <strong>{session?.user?.name ?? "User"}</strong>
                  <small>{session?.user?.role ?? ""}</small>
                </span>
                <ChevronDown size={14} className={`vx-sb-profile-caret${profileOpen ? " open" : ""}`} aria-hidden="true" />
              </>
            )}
          </button>

          {profileOpen && (
            <div className="vx-sb-profile-menu" role="menu">
              <div className="vx-prof-card-head">
                <span className="vx-sb-avatar vx-sb-avatar-lg">
                  {session?.user?.image
                    ? <img src={session.user.image} alt={initials} className="g-hdr-avatar-img" />
                    : <span>{initials}</span>}
                  <span className="vx-sb-status-dot" aria-hidden="true" />
                </span>
                <div className="vx-prof-card-meta">
                  <strong>{session?.user?.name ?? "User"}</strong>
                  <small>{session?.user?.email ?? ""}</small>
                  <span className="vx-prof-role-pill">{session?.user?.role ?? "Member"}</span>
                </div>
              </div>
              <div className="g-topbar-user-sep" />
              <Link href="/dashboard/settings/profile" className="g-topbar-user-item" role="menuitem" onClick={() => { setProfileOpen(false); setMobileOpen(false) }}>
                <User size={15} /> {t("user.editProfile")}
              </Link>
              <Link href="/dashboard/settings/security" className="g-topbar-user-item" role="menuitem" onClick={() => { setProfileOpen(false); setMobileOpen(false) }}>
                <Lock size={15} /> {t("user.changePassword")}
              </Link>
              <Link href="/dashboard/settings" className="g-topbar-user-item" role="menuitem" onClick={() => { setProfileOpen(false); setMobileOpen(false) }}>
                <Building2 size={15} /> {t("user.companySettings")}
              </Link>
              <div className="g-topbar-user-sep" />
              {/* Development only: opens Ondi's test account chooser. */}
              {process.env.NODE_ENV !== "production" && (
                <button type="button" className="g-topbar-user-item" role="menuitem" onClick={() => signIn("ondi", { callbackUrl: "/dashboard" }, { prompt: "login" })}>
                  <Users size={15} /> Switch test account
                </button>
              )}
              <button type="button" className="g-topbar-user-item g-topbar-user-signout" role="menuitem" onClick={() => signOut({ callbackUrl: "/login" })}>
                <LogOut size={15} /> {t("user.signOut")}
              </button>
            </div>
          )}
        </div>

        <div className="vx-sb-footer vx-sb-footer-tools" ref={toolsRef}>
          {/* Language switcher */}
          <div className="vx-sb-tool-anchor">
            <button
              type="button"
              className={`vx-sb-lang-btn${langOpen ? " active" : ""}`}
              onClick={() => { setLangOpen(v => !v); setNotiOpen(false); setSkinOpen(false) }}
              aria-expanded={langOpen}
              aria-haspopup="menu"
              title="Language"
              data-tooltip={collapsed ? currentLang.label : undefined}
            >
              <span className="g-lang-flag-sm">{currentLang.flag}</span>
              {!collapsed && <span className="vx-sb-lang-code">{currentLang.short}</span>}
              {!collapsed && <ChevronDown size={12} aria-hidden="true" />}
            </button>

            {langOpen && (
              <div className="vx-sb-up-menu" role="menu">
                {LANG_OPTIONS.map(opt => (
                  <button
                    key={opt.code}
                    type="button"
                    role="menuitemradio"
                    aria-checked={lang === opt.code}
                    className={`g-lang-item${lang === opt.code ? " active" : ""}`}
                    onClick={() => { setLang(opt.code); setLangOpen(false) }}
                  >
                    <span className="g-lang-flag">{opt.flag}</span>
                    <span className="g-lang-texts">
                      <strong>{opt.label}</strong>
                      <small>{opt.sub}</small>
                    </span>
                    {lang === opt.code && <Check size={14} className="g-lang-check" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <button
            type="button"
            className="vx-sb-foot-icon"
            onClick={toggleFs}
            title={isFs ? "Exit fullscreen" : "Fullscreen"}
            aria-label={isFs ? "Exit fullscreen" : "Fullscreen"}
          >
            {isFs ? <Minimize size={15} aria-hidden="true" /> : <Maximize size={15} aria-hidden="true" />}
          </button>

          <button
            type="button"
            className="vx-sb-foot-icon"
            onClick={toggleTheme}
            title={theme === "light" ? "Dark mode" : "Light mode"}
            aria-label={theme === "light" ? "Dark mode" : "Light mode"}
          >
            {theme === "light" ? <Moon size={15} aria-hidden="true" /> : <Sun size={15} aria-hidden="true" />}
          </button>

          <div className="vx-sb-tool-anchor">
            <button
              type="button"
              className={`vx-sb-foot-icon${skinOpen ? " active" : ""}`}
              onClick={() => { setSkinOpen(v => !v); setLangOpen(false); setNotiOpen(false) }}
              aria-expanded={skinOpen}
              aria-haspopup="menu"
              aria-label="Theme style"
              title="Theme style"
            >
              <Palette size={15} aria-hidden="true" />
            </button>

            {skinOpen && (
              <div className="vx-sb-up-menu vx-sb-skin-menu" role="menu" aria-label="Theme and font">
                <div className="vx-sb-menu-label">Theme</div>
                {SKIN_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={skin === opt.id}
                    className={`g-lang-item${skin === opt.id ? " active" : ""}`}
                    onClick={() => { setDeviceSkin(opt.id); setSkinOpen(false) }}
                  >
                    <span className="g-skin-swatch" style={{ background: opt.swatch }} aria-hidden="true" />
                    <span className="g-lang-texts">
                      <strong>{opt.label}</strong>
                      <small>{opt.sub}</small>
                    </span>
                    {skin === opt.id && <Check size={14} className="g-lang-check" />}
                  </button>
                ))}
                <div className="vx-sb-menu-sep" role="separator" />
                <div className="vx-sb-menu-label">Heading font</div>
                {HEADING_FONT_OPTIONS.map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={headingFont === opt.id}
                    className={`g-lang-item${headingFont === opt.id ? " active" : ""}`}
                    onClick={() => { setDeviceFont(opt.id); setSkinOpen(false) }}
                  >
                    <span
                      className="g-font-glyph g-font-preview-text"
                      style={{ "--preview-font": opt.previewFamily, "--preview-weight": opt.previewWeight } as CSSProperties}
                      aria-hidden="true"
                    >
                      Aa
                    </span>
                    <span className="g-lang-texts">
                      <strong
                        className="g-font-preview-text"
                        style={{ "--preview-font": opt.previewFamily, "--preview-weight": opt.previewWeight } as CSSProperties}
                      >
                        {opt.label}
                      </strong>
                      <small>{opt.sub}</small>
                    </span>
                    {headingFont === opt.id && <Check size={14} className="g-lang-check" />}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="vx-sb-tool-anchor">
            <button
              type="button"
              className={`vx-sb-foot-icon${notiOpen ? " active" : ""}`}
              onClick={() => { setNotiOpen(v => !v); setLangOpen(false); setSkinOpen(false) }}
              aria-expanded={notiOpen}
              aria-label="Notifications"
              title="Notifications"
            >
              <Bell size={15} aria-hidden="true" />
              {unreadCount > 0 && <span className="vx-sb-noti-dot" aria-hidden="true" />}
            </button>

            {notiOpen && (
              <div className="vx-sb-up-menu vx-sb-noti-menu" role="dialog" aria-label="Notifications">
                <div className="vx-sb-noti-head">
                  <strong>Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}</strong>
                  {unreadCount > 0 && (
                    <button type="button" className="vx-sb-noti-mark" onClick={markAllRead}>
                      <CheckCheck size={13} /> Mark read
                    </button>
                  )}
                </div>
                <div className="vx-sb-noti-list">
                  {notifs.length === 0 ? (
                    <div className="vx-sb-noti-empty">All caught up</div>
                  ) : notifs.slice(0, 6).map(n => (
                    <Link
                      key={n.id}
                      href={n.link || "/dashboard/gms"}
                      className={`vx-sb-noti-item${n.isRead ? "" : " is-unread"}`}
                      onClick={() => setNotiOpen(false)}
                    >
                      <strong>{n.title}</strong>
                      {n.body && <small>{n.body}</small>}
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>
    </>
  )
}
