import { ExternalLink } from "lucide-react"

/** A screen whose data Hudumika owns: say so plainly and link to where it is changed. */
export function ManagedInHudumika({ title, children, href, action }: { title: string; children: React.ReactNode; href: string; action: string }) {
  return (
    <div className="g-card" style={{ maxWidth: 720 }}>
      <div className="g-card-header"><h2>{title}</h2></div>
      <div style={{ color: "var(--g-text-muted)", lineHeight: 1.6, marginBottom: 16 }}>{children}</div>
      <a href={href} target="_blank" rel="noreferrer" className="g-btn g-btn-primary"><ExternalLink size={15} /> {action}</a>
    </div>
  )
}

export const hudumikaWebUrl = () => (process.env.HUDUMIKA_WEB_URL ?? process.env.ONDI_ISSUER ?? "").replace(/\/+$/, "")
