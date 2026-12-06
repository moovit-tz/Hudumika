import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { getSettings, toMeta } from "@/lib/data/settings"
import { SettingsClient } from "./settings-client"

export const metadata = { title: "Settings" }

export default async function SettingsPage() {
  const session = await auth()
  if (!session?.user) redirect("/login")
  const [ws, settings] = await Promise.all([getWorkspace(), getSettings()])
  const hudumikaUrl = (process.env.HUDUMIKA_WEB_URL ?? process.env.ONDI_ISSUER ?? "").replace(/\/+$/, "")
  const t = ws.company
  const company = {
    id: t?.id ?? "", name: t?.name ?? "Workspace", slug: t?.slug ?? "", country: t?.country ?? null,
    currency: currencyFor(t?.country), plan: t?.plan ?? "", logo: t?.logoUrl ?? null, email: ws.user?.email ?? null,
  }
  return (
    <>
      <Header title="Settings" />
      <main className="g-main st-pad0">
        <SettingsClient company={company} meta={toMeta(settings)} branding={settings.branding} hudumikaUrl={hudumikaUrl}
          canEdit={session.user.role === "owner" || session.user.role === "super_admin"} />
      </main>
    </>
  )
}
