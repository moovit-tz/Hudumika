import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { searchModels, searchParts, getCoverage } from "@/lib/data/catalog"
import { buildPageMetadata } from "@/lib/seo"
import CatalogueClient from "./catalogue-client"
import { CLASSES } from "./_shared"

export const metadata = buildPageMetadata({
  title: "Catalogue",
  description: "Catalogue for part fitment, vehicle coverage, and catalogue imports in Gulax.",
  index: false,
})

type Search = { q?: string; scan?: string; cls?: string; year?: string; market?: string; stocked?: string; tab?: string }

export default async function CataloguePage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams
  const tab = sp.scan || sp.tab === "parts" ? "parts" : "models"
  // A stale or hand-edited link mustn't crash the page: drop filters the API would refuse.
  const cls = CLASSES.includes(sp.cls ?? "") ? sp.cls! : ""
  const year = /^\d{4}$/.test(sp.year ?? "") ? sp.year! : ""
  const q = (sp.q ?? "").trim().slice(0, 100)
  const scan = (sp.scan ?? "").trim().slice(0, 100)
  const market = (sp.market ?? "").slice(0, 120)
  const stocked = sp.stocked === "1" ? "1" : ""
  const [session, models, parts, coverage] = await Promise.all([
    auth(),
    tab === "models" ? searchModels({ q: q || undefined, asset_class: cls || undefined, year: year || undefined, market: market || undefined, limit: 200 }) : { models: [], total: 0 },
    tab === "parts" ? searchParts({ q: q || undefined, scan: scan || undefined, asset_class: cls || undefined, stocked: stocked || undefined, limit: 200 }) : { parts: [], total: 0 },
    getCoverage(),
  ])
  return (
    <CatalogueClient
      tab={tab}
      query={tab === "models" ? { q, scan: "", cls, year, market, stocked: "" } : { q: scan ? "" : q, scan, cls: scan ? "" : cls, year: "", market: "", stocked: scan ? "" : stocked }}
      models={models.models}
      parts={parts.parts}
      total={tab === "models" ? models.total : parts.total}
      canManage={!!session && can(session.user.role, "manage:jobcards")}
      stats={{
        models: coverage.by_class.reduce((s, c) => s + c.models, 0),
        parts: coverage.parts.reduce((s, c) => s + c.parts, 0),
        stocked: coverage.parts.reduce((s, c) => s + c.stocked, 0),
        withFitment: coverage.by_manufacturer.reduce((s, c) => s + c.with_fitment, 0),
        modelClasses: coverage.by_class.map(c => c.asset_class),
        partClasses: coverage.parts.map(c => c.asset_class),
        markets: coverage.by_market.map(m => m.market),
      }}
    />
  )
}
