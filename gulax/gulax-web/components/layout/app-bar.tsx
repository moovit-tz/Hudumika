"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useSession, signIn, signOut } from "next-auth/react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Search, Maximize, Minimize, Moon, Sun, Bell,
  LogOut, User, Users, Lock, Building2, ChevronDown,
  Check, CheckCheck, Trash2, X, ArrowUpRight, MoreHorizontal,
} from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { LANG_OPTIONS } from "@/lib/i18n-dict"
import { useModules } from "@/lib/module-context"

// ─── Types ──────────────────────────────────────────────────────────────

type Notification = {
  id: string; type: string; title: string
  body: string | null; link: string | null
  isRead: boolean; createdAt: number
}
type SearchResults = {
  vehicles:  Array<{ id: string; plate: string; make: string; model: string; year: number | null }>
  customers: Array<{ id: string; name: string; email: string | null; phone: string | null }>
  jobCards:  Array<{ id: string; number: string; status: string }>
}

// ─── Languages (from @/lib/i18n-dict) ───────────────────────────────────

// ─── Helpers ────────────────────────────────────────────────────────────

function timeAgo(ts: number) {
  const d = Math.floor(Date.now() / 1000 - ts)
  if (d < 60)    return "just now"
  if (d < 3600)  return `${Math.floor(d / 60)}m ago`
  if (d < 86400) return `${Math.floor(d / 3600)}h ago`
  return `${Math.floor(d / 86400)}d ago`
}

// ─── Component ──────────────────────────────────────────────────────────

type Props = { logoUrl?: string | null; companyName?: string | null }

export function AppBar({ logoUrl, companyName }: Props) {
  const { data: session } = useSession()
  const shop = (useModules().business ?? "garage") !== "garage"
  const path = usePathname()
  const { lang, setLang, t } = useI18n()

  // Panel open states
  const [searchOpen, setSearchOpen] = useState(false)
  const [langOpen,   setLangOpen]   = useState(false)
  const [notiOpen,   setNotiOpen]   = useState(false)
  const [userOpen,   setUserOpen]   = useState(false)

  // Preferences
  const [theme, setTheme] = useState<"light" | "dark">("light")
  const [isFs,  setFs]    = useState(false)
  const [logoFailed, setLogoFailed] = useState(false)

  // Search state
  const [query,         setQuery]         = useState("")
  const [results,       setResults]       = useState<SearchResults | null>(null)
  const [searchLoading, setSearchLoading] = useState(false)
  const [recent,        setRecent]        = useState<string[]>([])
  const searchInputRef = useRef<HTMLInputElement>(null)

  // Notifications state
  const [notifs,      setNotifs]      = useState<Notification[]>([])
  const [notiLoading, setNotiLoading] = useState(false)

  // Click-outside refs
  const langRef = useRef<HTMLDivElement>(null)
  const notiRef = useRef<HTMLDivElement>(null)
  const userRef = useRef<HTMLDivElement>(null)

  // ── Init from localStorage ──────────────────────────────────────────

  useEffect(() => {
    const savedTheme = (localStorage.getItem("theme") ?? "light") as "light" | "dark"
    // Saved preferences are read after hydration (the server can't see localStorage).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTheme(savedTheme)
    document.documentElement.setAttribute("data-theme", savedTheme)
    const onFs = () => setFs(!!document.fullscreenElement)
    document.addEventListener("fullscreenchange", onFs)
    return () => document.removeEventListener("fullscreenchange", onFs)
  }, [])

  // ── Click outside to close ─────────────────────────────────────────

  useEffect(() => {
    function handler(e: MouseEvent) {
      if (langRef.current && !langRef.current.contains(e.target as Node)) setLangOpen(false)
      if (notiRef.current && !notiRef.current.contains(e.target as Node)) setNotiOpen(false)
      if (userRef.current && !userRef.current.contains(e.target as Node)) setUserOpen(false)
    }
    document.addEventListener("mousedown", handler)
    return () => document.removeEventListener("mousedown", handler)
  }, [])

  // ── Fetch notifications on open ────────────────────────────────────

  // Loaded on arrival (so the bell's unread dot is real) and again whenever the panel opens.
  useEffect(() => {
    let gone = false
    fetch("/api/notifications")
      .then(r => (r.ok ? r.json() : { notifications: [] }))
      .then(d => { if (!gone) setNotifs(d.notifications ?? []) })
      .catch(() => {})
      .finally(() => { if (!gone) setNotiLoading(false) })
    return () => { gone = true }
  }, [notiOpen, path])

  // ── Search panel focus + recent ────────────────────────────────────

  const openSearch = useCallback(() => {
    setQuery(""); setResults(null); setSearchLoading(false)
    try { setRecent(JSON.parse(localStorage.getItem("gulax-searches") ?? "[]")) } catch { /* empty */ }
    setSearchOpen(true)
  }, [])

  useEffect(() => {
    if (!searchOpen) return
    const t = setTimeout(() => searchInputRef.current?.focus(), 60)
    return () => clearTimeout(t)
  }, [searchOpen])

  // ⌘K / Ctrl+K / ⌘/ / Ctrl+/ or header button opens search.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && (e.key.toLowerCase() === "k" || e.key === "/")) {
        e.preventDefault()
        openSearch()
      }
    }
    function onOpenEvent() {
      openSearch()
    }
    window.addEventListener("keydown", onKey)
    window.addEventListener("gulax:open-search", onOpenEvent)
    return () => {
      window.removeEventListener("keydown", onKey)
      window.removeEventListener("gulax:open-search", onOpenEvent)
    }
  }, [openSearch])

  function applyPageFilter(term: string) {
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("gulax:filter-query", { detail: term }))
    }
  }

  function changeQuery(q: string) {
    setQuery(q)
    applyPageFilter(q)
    if (q.length < 2) { setResults(null); setSearchLoading(false) } else setSearchLoading(true)
  }

  // ── Debounced search ───────────────────────────────────────────────

  useEffect(() => {
    if (!query || query.length < 2) return
    let gone = false
    const t = setTimeout(async () => {
      try {
        const r = await fetch(`/api/search?q=${encodeURIComponent(query)}`)
        const d = r.ok ? await r.json() : { vehicles: [], customers: [], jobCards: [] }
        if (!gone) setResults(d)
      } catch { if (!gone) setResults({ vehicles: [], customers: [], jobCards: [] }) }
      finally { if (!gone) setSearchLoading(false) }
    }, 300)
    return () => { gone = true; clearTimeout(t) }
  }, [query])

  // ── Actions ────────────────────────────────────────────────────────

  const toggleTheme = useCallback(() => {
    const next = theme === "light" ? "dark" : "light"
    setTheme(next)
    document.documentElement.setAttribute("data-theme", next)
    localStorage.setItem("theme", next)
  }, [theme])

  function toggleFs() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen?.()
    else document.exitFullscreen?.()
  }

  function changeLang(code: (typeof LANG_OPTIONS)[number]["code"]) {
    setLang(code)
    setLangOpen(false)
  }

  async function markNotiRead(id: string) {
    await fetch(`/api/notifications/${id}`, { method: "PATCH" })
    setNotifs(prev => prev.map(n => n.id === id ? { ...n, isRead: true } : n))
  }

  async function markAllRead() {
    await fetch("/api/notifications", { method: "PATCH" })
    setNotifs(prev => prev.map(n => ({ ...n, isRead: true })))
  }

  async function clearAll() {
    await fetch("/api/notifications", { method: "DELETE" })
    setNotifs([]); setNotiOpen(false)
  }

  function saveSearch(term: string) {
    const updated = [term, ...recent.filter(r => r !== term)].slice(0, 5)
    setRecent(updated)
    localStorage.setItem("gulax-searches", JSON.stringify(updated))
  }

  // ── Derived ────────────────────────────────────────────────────────

  const initials = session?.user?.name
    ? session.user.name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2)
    : "G"
  const unread      = notifs.filter(n => !n.isRead).length
  const activeLang  = LANG_OPTIONS.find(l => l.code === lang) ?? LANG_OPTIONS[1]
  const hasResults  = results && (results.vehicles.length + results.customers.length + results.jobCards.length) > 0

  // ── Render ─────────────────────────────────────────────────────────

  return (
    <>
      {/* ── Two-Piece Floating Glass Search Popup (Image 2 Design) ── */}
      {searchOpen && (
        <>
          <div className="g-srch-backdrop" onClick={() => setSearchOpen(false)} aria-hidden="true" />
          <div className="g-srch-stack" role="dialog" aria-modal="true" aria-label="Search Gulax">
            {/* Piece 1: Floating Double-Rimmed Input Capsule */}
            <div className="g-srch-top-rim">
              <div className="g-srch-box">
                <Search size={18} className="g-srch-ic" aria-hidden="true" />
                <input
                  ref={searchInputRef}
                  className="g-srch-input"
                  placeholder="What would you like to find today?"
                  value={query}
                  onChange={e => changeQuery(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Escape") setSearchOpen(false)
                    if (e.key === "Enter" && query.trim()) {
                      saveSearch(query.trim())
                      applyPageFilter(query.trim())
                      setSearchOpen(false)
                    }
                  }}
                  aria-label="Search"
                />
                {query ? (
                  <button type="button" className="g-srch-clear" onClick={() => changeQuery("")} aria-label="Clear search">
                    <X size={15} />
                  </button>
                ) : (
                  <span className="g-srch-shortcut" aria-hidden="true">
                    <kbd>⌘</kbd>
                    <span>+</span>
                    <kbd>/</kbd>
                  </span>
                )}
              </div>
            </div>

            {/* Piece 2: Detached Floating Glass Results Card */}
            <div className="g-srch-bottom-rim">
              <div className="g-srch-pointer" aria-hidden="true" />
              <div className="g-srch-results">
                {searchLoading && <div className="g-srch-status">Searching…</div>}

                {!searchLoading && query.trim().length >= 2 && results && (
                  <>
                    {query.trim() && (path.startsWith("/dashboard/jobcards") || path.startsWith("/dashboard/vehicles")) && (
                      <button
                        type="button"
                        className="g-srch-float-row"
                        onClick={() => { saveSearch(query.trim()); applyPageFilter(query.trim()); setSearchOpen(false) }}
                      >
                        <span className="g-srch-row-title">Filter current list for &ldquo;{query.trim()}&rdquo;</span>
                        <span className="g-srch-row-pills">
                          <span className="g-srch-pill-ic"><MoreHorizontal size={13} /></span>
                          <span className="g-srch-pill-ic"><ArrowUpRight size={13} /></span>
                        </span>
                      </button>
                    )}

                    {results.jobCards.map(j => (
                      <Link
                        key={`jc-${j.id}`}
                        href={`/dashboard/jobcards/${j.id}`}
                        className="g-srch-float-row"
                        onClick={() => { saveSearch(query); setSearchOpen(false) }}
                      >
                        <span className="g-srch-row-title">
                          Job Card #{j.number} <small className="g-srch-row-sub">· {j.status.replace(/_/g, " ")}</small>
                        </span>
                        <span className="g-srch-row-pills">
                          <span
                            className="g-srch-pill-ic"
                            title="Filter page by this job #"
                            onClick={e => { e.preventDefault(); e.stopPropagation(); applyPageFilter(j.number); setSearchOpen(false) }}
                          >
                            <MoreHorizontal size={13} />
                          </span>
                          <span className="g-srch-pill-ic"><ArrowUpRight size={13} /></span>
                        </span>
                      </Link>
                    ))}

                    {results.vehicles.map(v => (
                      <Link
                        key={`vh-${v.id}`}
                        href={`/dashboard/vehicles/${v.id}`}
                        className="g-srch-float-row"
                        onClick={() => { saveSearch(query); setSearchOpen(false) }}
                      >
                        <span className="g-srch-row-title">
                          {v.plate} <small className="g-srch-row-sub">· {v.make} {v.model}</small>
                        </span>
                        <span className="g-srch-row-pills">
                          <span
                            className="g-srch-pill-ic"
                            title="Filter page by this plate"
                            onClick={e => { e.preventDefault(); e.stopPropagation(); applyPageFilter(v.plate); setSearchOpen(false) }}
                          >
                            <MoreHorizontal size={13} />
                          </span>
                          <span className="g-srch-pill-ic"><ArrowUpRight size={13} /></span>
                        </span>
                      </Link>
                    ))}

                    {results.customers.map(c => (
                      <Link
                        key={`cu-${c.id}`}
                        href={`/dashboard/customers/${c.id}`}
                        className="g-srch-float-row"
                        onClick={() => { saveSearch(query); setSearchOpen(false) }}
                      >
                        <span className="g-srch-row-title">
                          {c.name} <small className="g-srch-row-sub">{c.phone ? `· ${c.phone}` : ""}</small>
                        </span>
                        <span className="g-srch-row-pills">
                          <span
                            className="g-srch-pill-ic"
                            title="Filter page by customer"
                            onClick={e => { e.preventDefault(); e.stopPropagation(); applyPageFilter(c.name); setSearchOpen(false) }}
                          >
                            <MoreHorizontal size={13} />
                          </span>
                          <span className="g-srch-pill-ic"><ArrowUpRight size={13} /></span>
                        </span>
                      </Link>
                    ))}

                    {!hasResults && <div className="g-srch-status">No matching records for &ldquo;{query}&rdquo;</div>}
                  </>
                )}

                {!searchLoading && query.trim().length < 2 && (
                  <>
                    {recent.map(r => (
                      <button
                        key={`rec-${r}`}
                        type="button"
                        className="g-srch-float-row"
                        onClick={() => changeQuery(r)}
                      >
                        <span className="g-srch-row-title">{r}</span>
                        <span className="g-srch-row-pills">
                          <span className="g-srch-pill-ic"><MoreHorizontal size={13} /></span>
                          <span className="g-srch-pill-ic"><ArrowUpRight size={13} /></span>
                        </span>
                      </button>
                    ))}

                    {[
                      { label: "Active Job Cards & Workshop Intake", href: "/dashboard/jobcards" },
                      { label: "Customer Vehicles & Service History", href: "/dashboard/vehicles" },
                      { label: "Customer Directory & Accounts", href: "/dashboard/customers" },
                      { label: "Fleet & Equipment · Service Records", href: "/dashboard/assets" },
                    ].slice(0, Math.max(2, 4 - recent.length)).map(item => (
                      <Link
                        key={item.href}
                        href={item.href}
                        className="g-srch-float-row"
                        onClick={() => setSearchOpen(false)}
                      >
                        <span className="g-srch-row-title">{item.label}</span>
                        <span className="g-srch-row-pills">
                          <span className="g-srch-pill-ic"><MoreHorizontal size={13} /></span>
                          <span className="g-srch-pill-ic"><ArrowUpRight size={13} /></span>
                        </span>
                      </Link>
                    ))}
                  </>
                )}
              </div>
            </div>
          </div>
        </>
      )}

      {/* ── Veylix Dual-Capsule Floating Header (Home overview only; workspace pages use sidebar tools) ── */}
      {path === "/dashboard" && (
      <header className="g-topbar vx-topbar g-topbar--home">
      <div className="g-topbar-inner vx-topbar-inner">

        {/* Left Frosted Capsule: Brand (home only) + Search Trigger + Diagrams Shortcut */}
        <div className="vx-header-primary">
          {path === "/dashboard" && (
            <Link href="/dashboard" className="g-topbar-brand vx-brand">
              {logoUrl && !logoFailed ? (
                <img
                  src={logoUrl}
                  alt={companyName ?? "Gulax"}
                  className="g-topbar-co-logo"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <>
                  <span className="vx-brand-mark" aria-hidden="true">
                    <Image src="/gulax-icon.svg" alt="Gulax" width={24} height={24} priority unoptimized />
                  </span>
                  <span className="g-topbar-name">{companyName ?? "Gulax"}</span>
                </>
              )}
            </Link>
          )}

          <button type="button" className="vx-search-trigger" onClick={openSearch} aria-label="Search">
            <Search size={17} aria-hidden="true" />
            <span>{t(shop ? "search.placeholderShop" : "search.placeholder")}</span>
            <kbd className="g-header-kbd">⌘K</kbd>
          </button>
        </div>

        {/* Right Capsule: Language, Fullscreen, Theme, Bell, User */}
        <div className="vx-header-tools">

        {/* Language switcher */}
        <div className="g-lang-wrap" ref={langRef}>
          <button
            type="button"
            className={`vx-lang-btn${langOpen ? " is-open" : ""}`}
            onClick={() => { setLangOpen(v => !v); setNotiOpen(false); setUserOpen(false) }}
            aria-expanded={langOpen}
            aria-haspopup="listbox"
            aria-label={`Language: ${activeLang.label}`}
            title={`${activeLang.label} (${activeLang.sub})`}
          >
            <span className="vx-lang-flag" aria-hidden="true">{activeLang.flag}</span>
            <span className="vx-lang-code">{activeLang.short}</span>
            <ChevronDown size={13} className={`g-lang-caret${langOpen ? " open" : ""}`} aria-hidden="true" />
          </button>
          {langOpen && (
            <div className="g-lang-menu" role="listbox" aria-label="Select language">
              {LANG_OPTIONS.map(l => (
                <button key={l.code} type="button" role="option" aria-selected={l.code === lang} className={`g-lang-item${l.code === lang ? " active" : ""}`} onClick={() => changeLang(l.code)}>
                  <span className="g-lang-flag" aria-hidden="true">{l.flag}</span>
                  <span className="g-lang-texts">
                    <strong>{l.label}</strong>
                    <small>{l.sub}</small>
                  </span>
                  {l.code === lang && <Check size={14} className="g-lang-check" aria-hidden="true" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Fullscreen */}
        <button type="button" className="g-hdr-icon-btn g-hdr-fs-btn" onClick={toggleFs} aria-label={isFs ? "Exit fullscreen" : "Enter fullscreen"}>
          {isFs ? <Minimize size={21} /> : <Maximize size={21} />}
        </button>

        {/* Theme */}
        <button type="button" className="g-hdr-icon-btn" onClick={toggleTheme} aria-label="Toggle theme">
          {theme === "dark" ? <Sun size={21} /> : <Moon size={21} />}
        </button>

        {/* Notifications */}
        <div className="g-hdr-bell-wrap" ref={notiRef}>
          <button type="button" className="g-hdr-icon-btn" aria-label="Notifications" onClick={() => { setNotiOpen(v => !v); setLangOpen(false); setUserOpen(false) }}>
            <Bell size={21} />
          </button>
          {unread > 0 && <span className="g-hdr-bell-dot" aria-hidden="true" />}

          {notiOpen && (
            <div className="g-noti-panel" role="dialog" aria-label="Notifications">
              <div className="g-noti-head">
                <span className="g-noti-title">
                  Notifications
                  {unread > 0 && <span className="g-noti-badge">{unread}</span>}
                </span>
                <div className="g-noti-actions">
                  {unread > 0 && (
                    <button type="button" className="g-noti-action-btn" onClick={markAllRead} title="Mark all read">
                      <CheckCheck size={15} />
                    </button>
                  )}
                  {notifs.length > 0 && (
                    <button type="button" className="g-noti-action-btn" onClick={clearAll} title="Clear all">
                      <Trash2 size={15} />
                    </button>
                  )}
                </div>
              </div>
              <div className="g-noti-list">
                {notiLoading
                  ? <div className="g-noti-empty">Loading…</div>
                  : notifs.length === 0
                    ? <div className="g-noti-empty"><Bell size={28} aria-hidden="true" /><br />No notifications</div>
                    : notifs.map(n => {
                        const cls = `g-noti-item${n.isRead ? "" : " unread"}`
                        const body = (
                          <>
                            <span className={`g-noti-dot${n.isRead ? " read" : ""}`} />
                            <div className="g-noti-content">
                              <div className="g-noti-item-title">{n.title}</div>
                              {n.body && <div className="g-noti-item-body">{n.body}</div>}
                              <div className="g-noti-item-time">{timeAgo(n.createdAt)}</div>
                            </div>
                          </>
                        )
                        return n.link ? (
                          <Link key={n.id} href={n.link} className={cls} onClick={() => { markNotiRead(n.id); setNotiOpen(false) }}>
                            {body}
                          </Link>
                        ) : (
                          <div key={n.id} className={cls} role="button" onClick={() => markNotiRead(n.id)}>
                            {body}
                          </div>
                        )
                      })
                }
              </div>
            </div>
          )}
        </div>

        {path === "/dashboard" && (
          <>
            <div className="g-topbar-divider" />

            {/* User menu (Home only — on workspace pages profile lives in the sidebar) */}
            <div className="g-topbar-user" ref={userRef}>
              <button type="button" className="g-topbar-user-btn" onClick={() => { setUserOpen(v => !v); setLangOpen(false); setNotiOpen(false) }} aria-expanded={userOpen} aria-haspopup="menu">
                <div className="g-hdr-avatar" aria-hidden="true">
                  {session?.user?.image
                    ? <img src={session.user.image} alt={initials} className="g-hdr-avatar-img" />
                    : <span>{initials}</span>}
                </div>
                <div className="g-topbar-user-info">
                  <span className="g-topbar-user-name">{session?.user?.name ?? "User"}</span>
                  <span className="g-topbar-user-role">{session?.user?.role ?? ""}</span>
                </div>
                <ChevronDown size={16} className={`g-topbar-caret${userOpen ? " open" : ""}`} aria-hidden="true" />
              </button>

              {userOpen && (
                <div className="g-topbar-user-menu" role="menu">
                  <div className="g-topbar-user-header">
                    <div className="g-topbar-user-hname">{session?.user?.name}</div>
                    <div className="g-topbar-user-hemail">{session?.user?.email}</div>
                  </div>
                  <div className="g-topbar-user-sep" />
                  <Link href="/dashboard/settings/profile" className="g-topbar-user-item" role="menuitem" onClick={() => setUserOpen(false)}>
                    <User size={15} /> {t("user.editProfile")}
                  </Link>
                  <Link href="/dashboard/settings/security" className="g-topbar-user-item" role="menuitem" onClick={() => setUserOpen(false)}>
                    <Lock size={15} /> {t("user.changePassword")}
                  </Link>
                  <Link href="/dashboard/settings" className="g-topbar-user-item" role="menuitem" onClick={() => setUserOpen(false)}>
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
          </>
        )}

        </div>{/* vx-header-tools */}

      </div>{/* g-topbar-inner */}
      </header>
      )}
    </>
  )
}
