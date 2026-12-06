"use client"

import { useState, useEffect } from "react"
import Link from "next/link"
import Image from "next/image"
import { usePathname } from "next/navigation"
import { useSession } from "next-auth/react"
import { can, type Permission } from "@/lib/permissions"
import { useModules } from "@/lib/module-context"
import { WorkspaceSwitcher } from "./workspace-switcher"
import { WORKSPACES, workspaceFor, moduleOn, type ModuleFlags, type WorkspaceId } from "@/lib/workspaces"
import {
  LayoutDashboard, ClipboardList, Car, UserCircle,
  Receipt, Package, TrendingUp, Store, Users,
  CreditCard, Settings, ShoppingBag, ShoppingCart, Tag, FileText, BookOpen,
  Shield, Banknote, AlertTriangle, Calculator, Plane, Truck, AlertOctagon,
  Boxes, MapPin, PackageCheck, ChevronLeft, ChevronDown, Menu, X, PanelLeftClose, PanelLeftOpen,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"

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
  if (workspace === "admin") {
    return [
      { title: "Workspace", items: filterItems([
        { href: "/dashboard/billing",  label: "Billing",  Icon: CreditCard, exact: false, permission: "view:billing"  },
        { href: "/dashboard/settings", label: "Settings", Icon: Settings,   exact: false, permission: "view:settings" },
        { href: "/dashboard/team",     label: "Team",     Icon: Users,      exact: false, permission: "view:team"     },
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  if (workspace === "marketplace") {
    return [
      { title: "Spares Store", items: filterItems([
        { href: "/dashboard/store",            label: "Overview",   Icon: ShoppingBag,  exact: true,  permission: "view:marketplace"   },
        { href: "/dashboard/store/products",   label: "Products",   Icon: Package,      exact: false, permission: "view:marketplace"   },
        { href: "/dashboard/store/categories", label: "Categories", Icon: Tag,          exact: false, permission: "manage:marketplace" },
        { href: "/dashboard/store/orders",     label: "Orders",     Icon: ShoppingCart, exact: false, permission: "view:marketplace"   },
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  if (workspace === "insurance") {
    return [
      { title: "Motor Insurance", items: filterItems([
        { href: "/dashboard/insurance",          label: "Overview",  Icon: Shield,        exact: true,  permission: "view:insurance"   },
        { href: "/dashboard/insurance/policies", label: "Policies",  Icon: FileText,      exact: false, permission: "view:insurance"   },
        { href: "/dashboard/insurance/claims",   label: "Claims",    Icon: AlertTriangle, exact: false, permission: "view:insurance"   },
        { href: "/dashboard/insurance/quote",    label: "Get Quote", Icon: Calculator,    exact: false, permission: "manage:insurance" },
        { href: "/dashboard/insurance/insurers", label: "Insurers",  Icon: Shield,        exact: false, permission: "view:insurance"   },
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  if (workspace === "finance") {
    return [
      { title: "Asset Finance", items: filterItems([
        { href: "/dashboard/store/finance",       label: "Overview",     Icon: Banknote, exact: true,  permission: "view:finance"   },
        { href: "/dashboard/store/finance/loans", label: "Applications", Icon: FileText, exact: false, permission: "manage:finance" },
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  if (workspace === "anga") {
    return [
      { title: "AOG & Quoting", items: filterItems([
        { href: "/dashboard/anga/aog",    label: "AOG Desk", Icon: AlertOctagon,  exact: false, permission: "view:anga" },
        { href: "/dashboard/anga/rfqs",   label: "RFQs",     Icon: ClipboardList, exact: false, permission: "view:anga" },
        { href: "/dashboard/anga/quotes", label: "Quotes",   Icon: FileText,      exact: false, permission: "view:anga" },
      ], role) },
      { title: "Catalogue & Stock", items: filterItems([
        { href: "/dashboard/anga",                    label: "Catalogue", Icon: Plane,        exact: true,  permission: "view:anga" },
        { href: "/dashboard/anga/receiving",          label: "Receiving", Icon: PackageCheck, exact: false, permission: "view:anga" },
        { href: "/dashboard/anga/inventory",          label: "Inventory", Icon: Boxes,        exact: false, permission: "view:anga" },
        { href: "/dashboard/anga/inventory/locations", label: "Locations", Icon: MapPin,       exact: false, permission: "view:anga" },
      ], role) },
      { title: "Parties", items: filterItems([
        { href: "/dashboard/anga/customers", label: "Customers", Icon: UserCircle, exact: false, permission: "view:anga" },
        { href: "/dashboard/anga/suppliers", label: "Suppliers", Icon: Truck,      exact: false, permission: "view:anga" },
      ], role) },
    ].filter(s => s.items.length > 0)
  }

  // GMS default — grouped cleanly for vertical sidebar
  return [
    { title: "Workshop", items: filterItems([
      { href: "/dashboard/gms",       label: "GMS Board",   Icon: LayoutDashboard, exact: true,  permission: "view:dashboard" },
      { href: "/dashboard/jobcards",  label: "Job Cards",   Icon: ClipboardList,   exact: false, permission: "view:jobcards"  },
      { href: "/dashboard/vehicles",  label: "Vehicles",    Icon: Car,             exact: false, permission: "view:vehicles"  },
      { href: "/dashboard/yard",      label: "Yard & Wash", Icon: MapPin,          exact: false, permission: "view:dashboard" },
      { href: "/dashboard/customers", label: "Customers",   Icon: UserCircle,      exact: false, permission: "view:customers" },
    ], role) },
    { title: "Catalogue & Lifecycle", items: filterItems([
      { href: "/dashboard/catalogue",   label: "Catalogue",   Icon: BookOpen,   exact: false, permission: "view:dashboard"   },
      { href: "/dashboard/diagrams",    label: "Diagrams",    Icon: Boxes,      exact: false, permission: "view:dashboard"   },
      { href: "/dashboard/assets",      label: "Passports",   Icon: Shield,     exact: false, permission: "view:dashboard"   },
      { href: "/dashboard/parts",       label: "Parts Stock", Icon: Package,    exact: false, permission: "view:dashboard"   },
      { href: "/dashboard/calculator",  label: "Calculator",  Icon: Calculator, exact: false, permission: "view:dashboard"   },
      ...(modules.marketplace !== false ? [{ href: "/dashboard/marketplace", label: "Marketplace", Icon: Store, exact: false, permission: "view:marketplace" as Permission }] : []),
    ], role) },
    { title: "Finance & Insights", items: filterItems([
      { href: "/dashboard/estimates",   label: "Estimates",  Icon: FileText,   exact: false, permission: "view:invoices"  },
      { href: "/dashboard/invoices",    label: "Invoices",   Icon: Receipt,    exact: false, permission: "view:invoices"  },
      { href: "/dashboard/reports/tco", label: "TCO & Fuel", Icon: TrendingUp, exact: false, permission: "view:dashboard" },
      { href: "/dashboard/analytics",   label: "Analytics",  Icon: TrendingUp, exact: false, permission: "view:analytics" },
    ], role) },
  ].filter(s => s.items.length > 0)
}

export function TopNav() {
  const path    = usePathname()
  const modules = useModules()
  const { data: session } = useSession()
  const role      = session?.user?.role ?? "mechanic"
  // A workspace switched off in Settings ▸ Modules falls back to the garage menu.
  const here      = workspaceFor(path)
  const workspace = moduleOn(here, modules) ? here : "gms"
  const sections  = buildSections(modules, role, workspace)

  const [collapsed, setCollapsed] = useState(false)
  const [mobileOpen, setMobileOpen] = useState(false)
  const [closedGroups, setClosedGroups] = useState<Record<string, boolean>>({})

  useEffect(() => {
    const saved = typeof window !== "undefined" ? localStorage.getItem("gereji-sb-collapsed") === "true" : false
    setCollapsed(saved)
  }, [])

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "b") {
        e.preventDefault()
        setCollapsed(prev => {
          const next = !prev
          try { localStorage.setItem("gereji-sb-collapsed", String(next)) } catch {}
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
      try { localStorage.setItem("gereji-sb-collapsed", String(next)) } catch {}
      return next
    })
  }

  function toggleGroup(key: string) {
    setClosedGroups(prev => ({ ...prev, [key]: !prev[key] }))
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

        <Link href="/dashboard" className="vx-sb-brand" onClick={() => setMobileOpen(false)}>
          <span className="vx-brand-mark" aria-hidden="true">
            <Image src="/gereji-icon.svg" alt="Gereji" width={24} height={24} priority unoptimized />
          </span>
          {!collapsed && (
            <span className="vx-sb-brand-text">
              <strong>Gereji</strong>
              <small>{WORKSPACES[workspace].label}</small>
            </span>
          )}
        </Link>

        <div className="vx-sb-switcher">
          <WorkspaceSwitcher compact={collapsed} onSelect={() => setMobileOpen(false)} />
        </div>

        <nav className="vx-sb-nav">
          {sections.map((section, si) => {
            const groupKey = `${workspace}:${section.title ?? si}`
            const isGroupClosed = !collapsed && !!closedGroups[groupKey]
            return (
              <div key={groupKey} className={`vx-sb-group${isGroupClosed ? " is-group-closed" : ""}`}>
                {section.title && !collapsed && (
                  <button
                    type="button"
                    className="vx-sb-group-toggle"
                    onClick={() => toggleGroup(groupKey)}
                    aria-expanded={!isGroupClosed}
                  >
                    <span>{section.title}</span>
                    <ChevronDown
                      size={13}
                      className="vx-sb-group-caret"
                      style={{ transform: isGroupClosed ? "rotate(-90deg)" : "none" }}
                    />
                  </button>
                )}
                {collapsed && si > 0 && <div className="vx-sb-group-divider" aria-hidden="true" />}
                {!isGroupClosed && (
                  <ul className="vx-sb-list">
                    {section.items.map(item => {
                      const active = item.exact
                        ? path === item.href
                        : path === item.href || path.startsWith(item.href + "/")
                      return (
                        <li key={item.href}>
                          <Link
                            href={item.href}
                            className={`vx-sb-link${active ? " active" : ""}`}
                            aria-current={active ? "page" : undefined}
                            data-tooltip={collapsed ? item.label : undefined}
                            title={collapsed ? item.label : undefined}
                            onClick={() => setMobileOpen(false)}
                          >
                            <item.Icon size={18} className="vx-sb-ic" aria-hidden="true" />
                            {!collapsed && <span className="vx-sb-label">{item.label}</span>}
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

        <div className="vx-sb-footer">
          <Link href="/dashboard" className="vx-sb-link" title="All Modules" onClick={() => setMobileOpen(false)}>
            <LayoutDashboard size={18} className="vx-sb-ic" aria-hidden="true" />
            {!collapsed && <span className="vx-sb-label">All Modules</span>}
          </Link>
          {can(role, "view:settings") && (
            <Link href="/dashboard/settings" className="vx-sb-link" title="Settings" onClick={() => setMobileOpen(false)}>
              <Settings size={18} className="vx-sb-ic" aria-hidden="true" />
              {!collapsed && <span className="vx-sb-label">Settings</span>}
            </Link>
          )}
          <button
            type="button"
            className="vx-sb-link vx-sb-footer-toggle"
            onClick={toggleCollapse}
            title={collapsed ? "Expand sidebar (Ctrl+B)" : "Collapse sidebar (Ctrl+B)"}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? (
              <PanelLeftOpen size={18} className="vx-sb-ic" aria-hidden="true" />
            ) : (
              <>
                <PanelLeftClose size={18} className="vx-sb-ic" aria-hidden="true" />
                <span className="vx-sb-label">Collapse</span>
                <kbd className="vx-sb-kbd">⌘B</kbd>
              </>
            )}
          </button>
        </div>
      </aside>
    </>
  )
}
