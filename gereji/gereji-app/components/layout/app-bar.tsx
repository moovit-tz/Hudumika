"use client"

import { useState, useEffect, useCallback, useRef } from "react"
import { useSession, signOut } from "next-auth/react"
import Image from "next/image"
import Link from "next/link"
import { usePathname } from "next/navigation"
import {
  Search, Maximize, Minimize, Moon, Sun, Bell,
  LogOut, User, Lock, Building2, ChevronDown,
  Check, CheckCheck, Trash2, X, Car, UserCircle, ClipboardList, ArrowRight, Clock,
} from "lucide-react"
import { useI18n } from "@/lib/i18n"
import { LANG_OPTIONS } from "@/lib/i18n-dict"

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
    try { setRecent(JSON.parse(localStorage.getItem("gereji-searches") ?? "[]")) } catch { /* empty */ }
    setSearchOpen(true)
  }, [])

  useEffect(() => {
    if (!searchOpen) return
    const t = setTimeout(() => searchInputRef.current?.focus(), 60)
    return () => clearTimeout(t)
  }, [searchOpen])

  // ⌘K / Ctrl+K opens search (the shortcut shown on the search button).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openSearch() }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [openSearch])

  function changeQuery(q: string) {
    setQuery(q)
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
    localStorage.setItem("gereji-searches", JSON.stringify(updated))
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
      {/* ── Centered Search Popup Modal ── */}
      {searchOpen && (
        <>
          <div className="g-srch-backdrop" onClick={() => setSearchOpen(false)} aria-hidden="true" />
          <div className="g-srch-panel" role="dialog" aria-modal="true" aria-label="Search Gereji">
            <div className="g-srch-box">
              <Search size={18} className="g-srch-ic g-srch-ic-blue" aria-hidden="true" />
              <input
                ref={searchInputRef}
                className="g-srch-input"
                placeholder={t("search.placeholder")}
                value={query}
                onChange={e => changeQuery(e.target.value)}
                onKeyDown={e => { if (e.key === "Escape") setSearchOpen(false) }}
                aria-label="Search"
              />
              {query && (
                <button type="button" className="g-srch-clear" onClick={() => changeQuery("")} aria-label="Clear search">
                  <X size={15} />
                </button>
              )}
              <button
                type="button"
                className="g-header-kbd"
                onClick={() => setSearchOpen(false)}
                aria-label="Close search"
                style={{ cursor: "pointer" }}
              >
                ESC
              </button>
            </div>

            <div className="g-srch-results">
              {!query && recent.length > 0 && (
                <div className="g-srch-group">
                  <div className="g-srch-group-label">Recent</div>
                  {recent.map(r => (
                    <button key={r} type="button" className="g-srch-item" onClick={() => changeQuery(r)}>
                      <Clock size={13} className="g-srch-ic" /> {r}
                    </button>
                  ))}
                </div>
              )}

              {searchLoading && <div className="g-srch-status">Searching…</div>}

              {!searchLoading && results && (
                <>
                  {results.vehicles.length > 0 && (
                    <div className="g-srch-group">
                      <div className="g-srch-group-label">Vehicles</div>
                      {results.vehicles.map(v => (
                        <Link key={v.id} href={`/dashboard/vehicles/${v.id}`} className="g-srch-item"
                          onClick={() => { saveSearch(query); setSearchOpen(false) }}>
                          <Car size={13} className="g-srch-ic g-srch-ic-blue" />
                          <span className="g-srch-main">{v.plate}</span>
                          <span className="g-srch-sub">{v.make} {v.model}</span>
                          <ArrowRight size={12} className="g-srch-arr" />
                        </Link>
                      ))}
                    </div>
                  )}
                  {results.customers.length > 0 && (
                    <div className="g-srch-group">
                      <div className="g-srch-group-label">Customers</div>
                      {results.customers.map(c => (
                        <Link key={c.id} href={`/dashboard/customers/${c.id}`} className="g-srch-item"
                          onClick={() => { saveSearch(query); setSearchOpen(false) }}>
                          <UserCircle size={13} className="g-srch-ic g-srch-ic-purple" />
                          <span className="g-srch-main">{c.name}</span>
                          <span className="g-srch-sub">{c.phone ?? c.email ?? ""}</span>
                          <ArrowRight size={12} className="g-srch-arr" />
                        </Link>
                      ))}
                    </div>
                  )}
                  {results.jobCards.length > 0 && (
                    <div className="g-srch-group">
                      <div className="g-srch-group-label">Job Cards</div>
                      {results.jobCards.map(j => (
                        <Link key={j.id} href={`/dashboard/jobcards/${j.id}`} className="g-srch-item"
                          onClick={() => { saveSearch(query); setSearchOpen(false) }}>
                          <ClipboardList size={13} className="g-srch-ic g-srch-ic-amber" />
                          <span className="g-srch-main">#{j.number}</span>
                          <span className="g-srch-sub">{j.status}</span>
                          <ArrowRight size={12} className="g-srch-arr" />
                        </Link>
                      ))}
                    </div>
                  )}
                  {!hasResults && <div className="g-srch-status">No results for &ldquo;{query}&rdquo;</div>}
                </>
              )}

              {!query && recent.length === 0 && (
                <div className="g-srch-status g-srch-hint">{t("search.hint")}</div>
              )}
            </div>
          </div>
        </>
      )}

      {/* ── Veylix Dual-Capsule Floating Header ── */}
      <header className={`g-topbar vx-topbar${path === "/dashboard" ? " g-topbar--home" : ""}`}>
      <div className="g-topbar-inner vx-topbar-inner">

        {/* Left Frosted Capsule: Brand (home only) + Search Trigger + Diagrams Shortcut */}
        <div className="vx-header-primary">
          {path === "/dashboard" && (
            <Link href="/dashboard" className="g-topbar-brand vx-brand">
              {logoUrl && !logoFailed ? (
                <img
                  src={logoUrl}
                  alt={companyName ?? "Gereji"}
                  className="g-topbar-co-logo"
                  onError={() => setLogoFailed(true)}
                />
              ) : (
                <>
                  <span className="vx-brand-mark" aria-hidden="true">
                    <Image src="/gereji-icon.svg" alt="Gereji" width={24} height={24} priority unoptimized />
                  </span>
                  <span className="g-topbar-name">{companyName ?? "Gereji"}</span>
                </>
              )}
            </Link>
          )}

          <button type="button" className="vx-search-trigger" onClick={openSearch} aria-label="Search">
            <Search size={17} aria-hidden="true" />
            <span>{t("search.placeholder")}</span>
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
    </>
  )
}
