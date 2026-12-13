"use client"

import type { CSSProperties, ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft, Search } from "lucide-react"
import { PageCrumbs, openGerejiSearch } from "@/components/layout/header"
import "./entity-profile.css"

export type ProfileStatusTone = "green" | "amber" | "red" | "blue" | "muted"

export type ProfileKpi = {
  label: string
  value: ReactNode
  sub?: ReactNode
  icon?: ReactNode
  tone?: "default" | "green" | "amber" | "red"
}

export type ProfileMetaChip = {
  icon?: ReactNode
  label: ReactNode
  href?: string
}

export type ProfileHeroProps = {
  backHref?: string
  backLabel?: string
  avatar: ReactNode
  avatarIsLogo?: boolean
  statusDot?: "active" | "warn" | "danger" | "muted"
  title: string
  status?: { label: string; tone?: ProfileStatusTone }
  tags?: string[]
  subtitle?: ReactNode
  meta?: ProfileMetaChip[]
  actions?: ReactNode
  kpis?: ProfileKpi[]
  /**
   * When set, the hero is the page's only head card: the back link, breadcrumbs
   * (ending in this label) and search sit in a strip at the top of the card, and
   * the page should not also render <Header>.
   */
  crumb?: string
  /** Heading level for the hero title. Defaults to "h1" when `crumb` makes this the sole banner, and "h2" below <Header>. */
  headingAs?: "h1" | "h2"
}

export function ProfileHero({
  backHref,
  backLabel,
  avatar,
  avatarIsLogo,
  statusDot,
  title,
  status,
  tags,
  subtitle,
  meta,
  actions,
  kpis,
  crumb,
  headingAs,
}: ProfileHeroProps) {
  const TitleTag = headingAs ?? (crumb ? "h1" : "h2")
  const backLink = backHref && (
    <Link href={backHref} className="g-prof-back-link">
      <ArrowLeft size={14} aria-hidden="true" />
      <span>{backLabel ?? "Back"}</span>
    </Link>
  )

  return (
    <>
      {backHref && !crumb && (
        <div className="g-prof-back-row">
          {backLink}
        </div>
      )}

      <section className={`g-card g-prof-hero${crumb ? " has-strip" : ""}`} aria-label={`${title} profile`}>
        {crumb && (
          <div className="g-prof-strip">
            {backLink}
            {backLink && <span className="g-prof-strip-sep" aria-hidden="true" />}
            <PageCrumbs current={crumb} className="g-prof-crumbs" />
            <button
              type="button"
              className="g-prof-strip-search"
              onClick={openGerejiSearch}
              aria-label="Open search"
              title="Search (⌘K or ⌘/)"
            >
              <Search size={14} aria-hidden="true" />
              <span>Search</span>
            </button>
          </div>
        )}
        <div className="g-prof-hero-head">
          <div className="g-prof-identity">
            <div className="g-prof-avatar-frame">
              <div className={`g-prof-avatar${avatarIsLogo ? " is-logo" : ""}`}>{avatar}</div>
              {statusDot && (
                <span
                  className={`g-prof-status-dot${statusDot === "warn" ? " is-warn" : statusDot === "danger" ? " is-danger" : statusDot === "muted" ? " is-muted" : ""}`}
                  aria-hidden="true"
                />
              )}
            </div>

            <div className="g-prof-details">
              <div className="g-prof-title-row">
                <TitleTag className="g-prof-title">{title}</TitleTag>
                {status && (
                  <span className={`g-prof-status-pill${status.tone ? ` tone-${status.tone}` : ""}`}>
                    {status.label}
                  </span>
                )}
                {tags?.filter(Boolean).map(tag => (
                  <span key={tag} className="g-prof-tag">{tag}</span>
                ))}
              </div>

              {subtitle && <div className="g-prof-subtitle">{subtitle}</div>}

              {meta && meta.length > 0 && (
                <div className="g-prof-meta-row">
                  {meta.map((m, idx) =>
                    m.href ? (
                      <a key={idx} href={m.href} className="g-prof-meta-item">
                        {m.icon}
                        <span>{m.label}</span>
                      </a>
                    ) : (
                      <span key={idx} className="g-prof-meta-item">
                        {m.icon}
                        <span>{m.label}</span>
                      </span>
                    ),
                  )}
                </div>
              )}
            </div>
          </div>

          {actions && <div className="g-prof-actions">{actions}</div>}
        </div>

        {kpis && kpis.length > 0 && (
          <div
            className="g-prof-kpi-bar"
            style={{ "--kpi-cols": Math.min(kpis.length, 6) } as CSSProperties}
          >
            {kpis.map((k, idx) => (
              <div key={idx} className="g-prof-kpi">
                <div className="g-prof-kpi-top">
                  <span className="g-prof-kpi-label">{k.label}</span>
                  {k.icon && <span className="g-prof-kpi-ic" aria-hidden="true">{k.icon}</span>}
                </div>
                <div className={`g-prof-kpi-val${k.tone && k.tone !== "default" ? ` tone-${k.tone}` : ""}`}>
                  {k.value}
                </div>
                {k.sub && <div className="g-prof-kpi-sub">{k.sub}</div>}
              </div>
            ))}
          </div>
        )}
      </section>
    </>
  )
}

export type ProfileTabItem = {
  id: string
  label: string
  icon?: ReactNode
  count?: number
}

export function ProfileTabs({
  tabs,
  active,
  onChange,
}: {
  tabs: ProfileTabItem[]
  active: string
  onChange: (id: string) => void
}) {
  return (
    <div className="g-card g-prof-tabs" role="tablist">
      {tabs.map(t => {
        const isActive = t.id === active
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            data-active={isActive ? "true" : "false"}
            className="g-prof-tab-btn"
            onClick={() => onChange(t.id)}
          >
            {t.icon}
            <span>{t.label}</span>
            {t.count !== undefined && <span className="g-prof-tab-badge">{t.count}</span>}
          </button>
        )
      })}
    </div>
  )
}

/** Tabs and the active tab's content in one card (no gap between the strip and the body). */
export function ProfileTabbedCard({
  tabs,
  active,
  onChange,
  children,
}: {
  tabs: ProfileTabItem[]
  active: string
  onChange: (id: string) => void
  children: ReactNode
}) {
  return (
    <section className="g-card g-prof-tabbed">
      <div className="g-prof-tabbed-strip" role="tablist">
        {tabs.map(t => {
          const isActive = t.id === active
          return (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              data-active={isActive ? "true" : "false"}
              className="g-prof-tab-btn"
              onClick={() => onChange(t.id)}
            >
              {t.icon}
              <span>{t.label}</span>
              {t.count !== undefined && <span className="g-prof-tab-badge">{t.count}</span>}
            </button>
          )
        })}
      </div>
      <div className="g-prof-tabbed-body" role="tabpanel">{children}</div>
    </section>
  )
}

export function ProfileSection({
  title,
  icon,
  action,
  children,
  padded = true,
  flat = false,
}: {
  title: ReactNode
  icon?: ReactNode
  action?: ReactNode
  children: ReactNode
  padded?: boolean
  /** A panel inside another card (e.g. ProfileTabbedCard): no card chrome of its own. */
  flat?: boolean
}) {
  return (
    <section className={flat ? "g-prof-section is-flat" : "g-card g-prof-section"}>
      <div className="g-prof-section-head">
        <h2 className="g-prof-section-title">
          {icon}
          <span>{title}</span>
        </h2>
        {action}
      </div>
      {padded ? <div className="g-prof-section-body">{children}</div> : children}
    </section>
  )
}

export function ProfileField({ label, value }: { label: string; value?: ReactNode }) {
  const empty = value === null || value === undefined || value === ""
  return (
    <div>
      <div className="g-prof-field-label">{label}</div>
      <div className={`g-prof-field-val${empty ? " is-empty" : ""}`}>{empty ? "—" : value}</div>
    </div>
  )
}
