import { ExternalLink } from "lucide-react"

/** A screen whose data Hudumika owns: say so plainly and link to where it is changed. */
export function ManagedInHudumika({
  title,
  children,
  href,
  action,
  fullWidth = false,
  className = "",
  badge,
  actionClassName = "g-btn g-btn-primary",
}: {
  title: string
  children: React.ReactNode
  href: string
  action: string
  fullWidth?: boolean
  className?: string
  badge?: string
  actionClassName?: string
}) {
  return (
    <div className={`g-card${className ? ` ${className}` : ""}`} style={fullWidth ? undefined : { maxWidth: 720 }}>
      <div className="g-card-header">
        <h2>{title}</h2>
        {badge ? <span className="g-badge">{badge}</span> : null}
      </div>
      <div style={{ color: "var(--g-text-muted)", lineHeight: 1.6, marginBottom: 16 }}>{children}</div>
      {href ? (
        <a href={href} target="_blank" rel="noreferrer" className={actionClassName}>
          <ExternalLink size={15} /> {action}
        </a>
      ) : null}
    </div>
  )
}

export const hudumikaWebUrl = () => (process.env.HUDUMIKA_WEB_URL ?? process.env.ONDI_ISSUER ?? "").replace(/\/+$/, "")
