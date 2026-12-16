import { publicRequest } from "@/lib/hudumika/public"
import { HudumikaError } from "@/lib/hudumika/client"
import { GulaxWordmark } from "@/components/ui/gulax-wordmark"
import { BookingPortal } from "./booking-portal"

import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Book online",
  description: "Book a wash or a parking space.",
  index: false,
})

type BookingView = {
  branch: { id: string; name: string; address: string | null }
  company: { name: string; logo_url: string | null }
  label: string
  /** Which kinds of booking this garage takes. */
  takes: { wash: boolean; parking: boolean }
  services: Array<{ id: string; name: string; size_class: string; duration_minutes: number; price: string; currency: string }>
  lanes: Array<{ id: string; code: string; zone: string; space_type: string; size_class: string; occupied: boolean }>
  parking_spaces: Array<{ id: string; code: string; zone: string; space_type: string; size_class: string; occupied: boolean }>
  tariff: { id: string; name: string; currency: string; grace_minutes: number; hourly_rate: string; daily_cap: string | null } | null
}

export default async function PublicBookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  let view: BookingView | null = null
  let problem = ""
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) {
    problem = "This booking link is not valid."
  } else {
    try {
      view = await publicRequest<BookingView>("GET", `/v1/gulax-booking/${token}`)
    } catch (e) {
      problem = e instanceof HudumikaError && e.status < 500
        ? e.message
        : "We could not load this booking page right now. Please try again shortly."
    }
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--g-bg)" }}>
      <header className="g-header" style={{ marginLeft: 0, gap: 10 }}>
        <GulaxWordmark height={26} />
        <span style={{ fontSize: 13, color: "var(--g-text-muted)" }}>{!view ? "Online booking" : view.takes.wash && view.takes.parking ? "Book a wash or parking" : view.takes.wash ? "Book a wash" : "Book parking"}</span>
      </header>
      <main style={{ padding: "24px max(16px, env(safe-area-inset-left, 0px))", maxWidth: 900, margin: "0 auto" }}>
        {!view ? (
          <div className="g-card g-empty">
            <h1 className="g-empty-title">Booking link unavailable</h1>
            <p className="g-empty-desc">{problem}</p>
          </div>
        ) : (
          <div style={{ display: "grid", gap: 16 }}>
            <div>
              <h1 className="jc-page-title" style={{ marginBottom: 4 }}>{view.company.name}</h1>
              <p className="g-text-muted" style={{ margin: 0 }}>
                {view.branch.name}{view.branch.address ? ` · ${view.branch.address}` : ""}
              </p>
            </div>
            <BookingPortal
              token={token}
              branchName={view.branch.name}
              takes={view.takes}
              services={view.services}
              lanes={view.lanes}
              parkingSpaces={view.parking_spaces}
              tariff={view.tariff}
            />
          </div>
        )}
      </main>
    </div>
  )
}
