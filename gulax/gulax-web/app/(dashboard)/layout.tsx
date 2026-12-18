import type { Metadata } from "next"
import { auth } from "@/lib/auth"
import { cookies } from "next/headers"
import { redirect } from "next/navigation"
import { isLang, type Lang } from "@/lib/i18n-dict"
import { LanguageProvider } from "@/lib/i18n"
import { getSettings } from "@/lib/data/settings"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"
import { AppBar } from "@/components/layout/app-bar"
import { TopNav } from "@/components/layout/topnav"
import { LayoutShell } from "@/components/layout/layout-shell"
import { FaviconSync } from "@/components/layout/favicon-sync"
import { CustomSelectEnhancer } from "@/components/ui/custom-select-enhancer"
import { SessionProvider } from "next-auth/react"
import { CurrencyProvider } from "@/lib/currency-context"
import { ModuleProvider } from "@/lib/module-context"
import type { BusinessType } from "@/lib/business"
import { IndustryProvider } from "@/lib/industry-context"
import { activeIndustry, workspaceIndustries } from "@/lib/data/industry"
import type { WorkspaceIndustry } from "@/lib/units"
import { BusinessSetup } from "@/components/business-setup/business-setup"
import { can } from "@/lib/permissions"

export async function generateMetadata(): Promise<Metadata> {
  let faviconUrl: string | null = null
  try {
    const ws = await getWorkspace()
    faviconUrl = ws.company?.faviconUrl ?? null
  } catch { /* fall back to default app icon */ }
  return {
    robots: { index: false, follow: false, nocache: true },
    ...(faviconUrl
      ? {
          icons: {
            icon: [{ url: faviconUrl }],
            shortcut: faviconUrl,
            apple: faviconUrl,
          },
        }
      : {}),
  }
}

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect("/login")
  const cookieStore = await cookies()
  const cookieLang = (cookieStore.get("gulax-lang") ?? cookieStore.get("gereji-lang"))?.value
  const initialLang: Lang = isLang(cookieLang) ? cookieLang : "en"

  let logoUrl: string | null = null
  let companyName: string | null = null
  let faviconUrl: string | null = null
  let currency = "TZS"
  let modules = { marketplace: true, insurance: true, finance: true, anga: true, yard: true, wash: true, business: (session.user.business ?? "garage") as BusinessType }
  let needsSetup = false

  let branding: Awaited<ReturnType<typeof getSettings>>["branding"] = { accent: "#ff9900", cardRadius: 18, density: "comfortable" as "comfortable" | "compact" }

  try {
    const [ws, settings] = await Promise.all([getWorkspace(), getSettings()])
    if (ws.company) {
      companyName = ws.company.name
      logoUrl = ws.company.logoUrl
      faviconUrl = ws.company.faviconUrl
      currency = currencyFor(ws.company.country)
    }
    modules = { ...settings.modules, business: ws.business.type }
    needsSetup = ws.business.needsSetup
    branding = settings.branding
  } catch { /* fall back to the Gulax defaults */ }

  let industries: WorkspaceIndustry[] = []
  let industry: string | null = null
  try { industries = await workspaceIndustries(); industry = (await activeIndustry()) ?? null } catch { /* no selector, vehicle wording */ }

  // Permitted workspace customisation (Settings ▸ Branding), validated by Hudumika.
  const accent = /^#[0-9a-f]{6}$/i.test(branding.accent) ? branding.accent : "#ff9900"
  const radius = Number.isInteger(branding.cardRadius) && branding.cardRadius >= 8 && branding.cardRadius <= 24 ? branding.cardRadius : 18
  const brandCss = `:root{--g-brand:${accent};--g-blue:${accent};--g-card-radius:${radius}px}` +
    // Compact density tightens controls only where a mouse is the pointer; touch keeps 44px targets.
    (branding.density === "compact"
      ? "@media (pointer:fine){.g-btn{min-height:36px!important}.g-btn-sm{min-height:32px!important}.g-input,.g-select,.njw-input,.st-form-input{min-height:38px!important}:is(.g-table,.list-table) td{padding:9px 12px!important}}"
      : "")

  return (
    <SessionProvider session={session}>
      <LanguageProvider initialLang={initialLang}>
      <CurrencyProvider currency={currency}>
        <ModuleProvider modules={modules}>
        <IndustryProvider industries={industries} active={industry}>
          <style data-gulax-skin={branding.theme ?? "classic"} data-gulax-font={branding.headingFont ?? "geist"}>{brandCss}</style>
          <FaviconSync url={faviconUrl} />
          <CustomSelectEnhancer />
          <AppBar logoUrl={faviconUrl ?? logoUrl} companyName={companyName} />
          <TopNav iconUrl={faviconUrl} companyName={companyName} />
          <LayoutShell>
            {children}
          </LayoutShell>
          {needsSetup && can(session.user.role, "manage:settings") && <BusinessSetup />}
        </IndustryProvider>
        </ModuleProvider>
      </CurrencyProvider>
      </LanguageProvider>
    </SessionProvider>
  )
}
