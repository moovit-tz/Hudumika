"use client"

import Link from "next/link"
import Image from "next/image"
import { usePathname } from "next/navigation"
import { signOut } from "next-auth/react"
import {
  LayoutDashboard, ClipboardList, Car, UserCircle,
  Receipt, Package, TrendingUp, Store, Users,
  CreditCard, Settings, LogOut, ShieldCheck, ChevronRight,
  ShoppingBag, ShoppingCart, Tag, FileText, Shield, Banknote,
  AlertTriangle, Calculator,
} from "lucide-react"
import type { LucideIcon } from "lucide-react"
import { useSession } from "next-auth/react"
import { can, type Permission } from "@/lib/permissions"

type NavItem = {
  href: string
  label: string
  Icon: LucideIcon
  exact: boolean
  badge?: string
  permission?: Permission
}

type NavSection = { label: string; items: NavItem[] }
type Modules = { marketplace?: boolean; insurance?: boolean; finance?: boolean }
type Workspace = "gms" | "marketplace" | "insurance" | "finance"

function getWorkspace(path: string): Workspace {
  if (path.startsWith("/dashboard/store/finance")) return "finance"
  if (path.startsWith("/dashboard/store"))         return "marketplace"
  if (path.startsWith("/dashboard/insurance"))     return "insurance"
  return "gms"
}

function filterItems(items: NavItem[], role: string): NavItem[] {
  return items.filter(item => !item.permission || can(role, item.permission))
}

const MANAGE_ITEMS: NavItem[] = [
  { href: "/dashboard/team",     label: "Team",     Icon: Users,          exact: false, permission: "view:team"     },
  { href: "/dashboard/billing",  label: "Billing",  Icon: CreditCard,     exact: false, permission: "view:billing"  },
  { href: "/dashboard/settings", label: "Settings", Icon: Settings,       exact: false, permission: "view:settings" },
]

function buildNav(modules: Modules, role: string, workspace: Workspace): NavSection[] {
  const manage: NavSection = {
    label: "Manage",
    items: filterItems(MANAGE_ITEMS, role),
  }

  // ── Marketplace workspace ────────────────────────────────────────────────
  if (workspace === "marketplace") {
    const items: NavItem[] = [
      { href: "/dashboard/store",            label: "Overview",   Icon: ShoppingBag,  exact: true,  permission: "view:marketplace"   },
      { href: "/dashboard/store/pos",        label: "POS", Icon: CreditCard, exact: false, permission: "view:marketplace"   },
      { href: "/dashboard/store/products",   label: "Products",   Icon: Package,      exact: false, permission: "view:marketplace"   },
      { href: "/dashboard/store/categories", label: "Categories", Icon: Tag,          exact: false, permission: "manage:marketplace" },
      { href: "/dashboard/store/orders",     label: "Orders",     Icon: ShoppingCart, exact: false, permission: "view:marketplace"   },
    ]
    return [
      { label: "Marketplace", items: filterItems(items, role) },
      manage,
    ].filter(s => s.items.length > 0)
  }

  // ── Insurance workspace ──────────────────────────────────────────────────
  if (workspace === "insurance") {
    const items: NavItem[] = [
      { href: "/dashboard/insurance",          label: "Overview",  Icon: Shield,        exact: true,  permission: "view:insurance"   },
      { href: "/dashboard/insurance/policies", label: "Policies",  Icon: FileText,      exact: false, permission: "view:insurance"   },
      { href: "/dashboard/insurance/claims",   label: "Claims",    Icon: AlertTriangle, exact: false, permission: "view:insurance"   },
      { href: "/dashboard/insurance/quote",    label: "Get Quote", Icon: Calculator,    exact: false, permission: "manage:insurance" },
      { href: "/dashboard/insurance/insurers", label: "Insurers",  Icon: Shield,        exact: false, permission: "view:insurance"   },
    ]
    return [
      { label: "Insurance", items: filterItems(items, role) },
      manage,
    ].filter(s => s.items.length > 0)
  }

  // ── Finance workspace ────────────────────────────────────────────────────
  if (workspace === "finance") {
    const items: NavItem[] = [
      { href: "/dashboard/store/finance",       label: "Overview",      Icon: Banknote, exact: true,  permission: "view:finance"   },
      { href: "/dashboard/store/finance/loans", label: "Applications",  Icon: FileText, exact: false, permission: "manage:finance" },
    ]
    return [
      { label: "Asset Financing", items: filterItems(items, role) },
      manage,
    ].filter(s => s.items.length > 0)
  }

  // ── GMS workspace (default) ──────────────────────────────────────────────
  const gmsSections: NavSection[] = [
    {
      label: "Main",
      items: filterItems([
        { href: "/dashboard",               label: "Overview",  Icon: LayoutDashboard, exact: true,  permission: "view:dashboard" },
        { href: "/dashboard/jobcards",       label: "Job Cards", Icon: ClipboardList,   exact: false, permission: "view:jobcards"  },
        { href: "/dashboard/vehicles",       label: "Vehicles",  Icon: Car,             exact: false, permission: "view:vehicles"  },
        { href: "/dashboard/customers",      label: "Customers", Icon: UserCircle,      exact: false, permission: "view:customers" },
      ], role),
    },
    {
      label: "Finance",
      items: filterItems([
        { href: "/dashboard/invoices",    label: "Invoices",    Icon: Receipt, exact: false, permission: "view:invoices" },
      ], role),
    },
    {
      label: "Intelligence",
      items: filterItems([
        { href: "/dashboard/analytics",   label: "Analytics",   Icon: TrendingUp, exact: false, permission: "view:analytics"   },
        { href: "/dashboard/marketplace", label: "Marketplace", Icon: Store,      exact: false, permission: "view:marketplace" },
      ], role),
    },
    manage,
  ]

  return gmsSections.filter(s => s.items.length > 0)
}

export function Sidebar({ logoUrl, companyName, modules = {} }: {
  logoUrl?: string | null
  companyName?: string | null
  modules?: Modules
}) {
  const path = usePathname()
  const { data: session } = useSession()
  const role = session?.user?.role ?? "mechanic"
  const workspace = getWorkspace(path)
  const nav = buildNav(modules, role, workspace)

  const initials = session?.user?.name
    ? session.user.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)
    : "G"

  return (
    <aside className="g-sidebar">
      {/* ── Brand / Logo ── */}
      <div className="g-sidebar-logo">
        <Link href="/dashboard" className="g-sidebar-brand">
          {logoUrl ? (
            <img src={logoUrl} alt={companyName ?? "Logo"} className="g-sidebar-co-logo" />
          ) : (
            <>
              <Image
                src="/gulax-icon.svg"
                alt="Gulax"
                width={26}
                height={26}
                priority
                unoptimized
                className="g-sidebar-brand-icon"
              />
              <span className="g-sidebar-brand-name">{companyName ?? "Gulax"}</span>
            </>
          )}
        </Link>
      </div>

      {/* ── Navigation ── */}
      <nav className="g-sidebar-nav" aria-label="Main navigation">
        {nav.map((section) => (
          <div key={section.label} className="g-nav-section">
            <p className="g-nav-label">{section.label}</p>
            {section.items.map((item) => {
              const active = item.exact
                ? path === item.href
                : path === item.href || path.startsWith(item.href + "/")
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`g-nav-link${active ? " active" : ""}`}
                >
                  <span className="g-nav-icon-wrap">
                    <item.Icon size={16} />
                  </span>
                  <span className="g-nav-link-label">{item.label}</span>
                  {active && <ChevronRight size={13} className="g-nav-link-arrow" />}
                </Link>
              )
            })}
          </div>
        ))}
      </nav>

      {/* ── Footer ── */}
      <div className="g-sidebar-footer">
        {role === "super_admin" && (
          <Link href="/dashboard/admin" className="g-nav-link g-nav-link-admin">
            <span className="g-nav-icon-wrap"><ShieldCheck size={16} /></span>
            <span className="g-nav-link-label">Super Admin</span>
          </Link>
        )}

        <div className="g-sidebar-user">
          <div className="g-sidebar-user-av">{initials}</div>
          <div className="g-sidebar-user-info">
            <div className="g-sidebar-user-name">{session?.user?.name ?? "User"}</div>
            <div className="g-sidebar-user-role">{session?.user?.role ?? ""}</div>
          </div>
          <button
            type="button"
            className="g-sidebar-signout"
            onClick={() => signOut({ callbackUrl: "/login" })}
            aria-label="Sign out"
            title="Sign out"
          >
            <LogOut size={15} />
          </button>
        </div>
      </div>
    </aside>
  )
}
