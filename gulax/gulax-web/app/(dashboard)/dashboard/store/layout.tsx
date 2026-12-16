import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { getSettings } from "@/lib/data/settings"
import { Header } from "@/components/layout/header"
import { Glyph } from "@/components/ui/glyph"
import { CartProvider } from "@/lib/cart-context"

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect("/login")

  let enabled = true
  try { enabled = session.user.business === "finance" || (await getSettings()).modules.marketplace } catch { /* Hudumika unreachable: don't hide the module */ }

  if (!enabled) {
    return (
      <>
        <Header title="Store" />
        <main className="g-main">
          <div className="ec-module-gate">
            <div className="ec-gate-icon"><Glyph name="Store" size={28} /></div>
            <h2 className="ec-gate-title">Store Module is Disabled</h2>
            <p className="ec-gate-desc">Enable the Store module in Settings → Modules to start selling products and services.</p>
            <a href="/dashboard/settings" className="g-btn g-btn-primary ec-gate-btn">
              Go to Settings → Modules
            </a>
          </div>
        </main>
      </>
    )
  }

  // Product pages add to the same cart the Marketplace uses (it lives in localStorage, so both stay in step).
  return <CartProvider>{children}</CartProvider>
}
