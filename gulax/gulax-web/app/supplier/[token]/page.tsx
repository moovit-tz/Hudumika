import { publicRequest } from "@/lib/hudumika/public"
import { HudumikaError } from "@/lib/hudumika/client"
import { GulaxWordmark } from "@/components/ui/gulax-wordmark"
import { PriceList, type Listing } from "./price-list"

import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Your price list",
  description: "Private supplier spare-parts pricing and availability link for Gulax workshops.",
  index: false,
})

type View = { supplier: { name: string; currency: string }; garage: { name: string }; expires_at: string; listings: Listing[] }

export default async function SupplierLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  let view: View | null = null
  let problem = ""
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(token)) problem = "This link is not valid."
  else {
    try { view = await publicRequest<View>("GET", `/v1/gulax-supplier-link/${token}`) }
    catch (e) { problem = e instanceof HudumikaError && e.status < 500 ? e.message : "We couldn't load your price list just now. Please try again shortly." }
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--g-bg)" }}>
      <header className="g-header" style={{ marginLeft: 0, gap: 8 }}>
        <GulaxWordmark height={26} />
        <span style={{ fontSize: 13, color: "var(--g-text-muted)" }}>Supplier price list</span>
      </header>
      <main style={{ padding: "24px max(16px, env(safe-area-inset-left, 0px))", maxWidth: 1100, margin: "0 auto" }}>
        {!view ? (
          <div className="g-card g-empty"><h1 className="g-empty-title">Link unavailable</h1><p className="g-empty-desc">{problem}</p></div>
        ) : (
          <>
            <h1 className="jc-page-title" style={{ marginBottom: 4 }}>{view.supplier.name}</h1>
            <p className="g-text-muted" style={{ marginTop: 0 }}>
              Parts you can supply to <strong>{view.garage.name}</strong>. They see your prices and availability as soon as you save.
              This link works until {new Date(view.expires_at).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}; keep it private.
            </p>
            <PriceList token={token} currency={view.supplier.currency} listings={view.listings} />
          </>
        )}
      </main>
    </div>
  )
}
