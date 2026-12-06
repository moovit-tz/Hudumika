import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { getSettings } from "@/lib/data/settings"
import { Header } from "@/components/layout/header"
import { Glyph } from "@/components/ui/glyph"

export default async function AngaLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect("/login")

  let enabled = true
  try { enabled = (await getSettings()).modules.anga } catch { /* Hudumika unreachable: don't hide the module */ }

  if (!enabled) {
    return (
      <>
        <Header title="Aviation Parts" />
        <main className="g-main">
          <div className="ec-module-gate">
            <div className="ec-gate-icon"><Glyph name="Plane" size={28} /></div>
            <h2 className="ec-gate-title">Aviation Parts Module is Disabled</h2>
            <p className="ec-gate-desc">Enable the Aviation Parts module in Settings → Modules to manage the ANGA catalogue.</p>
            <a href="/dashboard/settings" className="g-btn g-btn-primary ec-gate-btn">Go to Settings → Modules</a>
          </div>
        </main>
      </>
    )
  }

  return <>{children}</>
}
