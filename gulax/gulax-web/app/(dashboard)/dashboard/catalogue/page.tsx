import { searchModels, searchParts, getCoverage } from "@/lib/data/catalog"
import { buildPageMetadata } from "@/lib/seo"
import CatalogueClient from "./catalogue-client"

export const metadata = buildPageMetadata({
  title: "Catalogue",
  description: "Catalogue for part fitment, vehicle coverage, and catalogue imports in Gulax.",
  index: false,
})

export default async function CataloguePage({ searchParams }: { searchParams: Promise<{ q?: string; scan?: string; cls?: string; year?: string; tab?: string }> }) {
  const sp = await searchParams
  const tab = sp.scan || sp.tab === "parts" ? "parts" : "models"
  const [models, parts, coverage] = await Promise.all([
    tab === "models" ? searchModels({ q: sp.q, asset_class: sp.cls || undefined, year: sp.year || undefined, limit: 200 }) : Promise.resolve([]),
    tab === "parts" ? searchParts({ q: sp.q, scan: sp.scan, limit: 200 }) : Promise.resolve({ parts: [], exact: false }),
    getCoverage(),
  ])
  return (
    <CatalogueClient
      tab={tab}
      query={{ q: sp.q ?? "", scan: sp.scan ?? "", cls: sp.cls ?? "", year: sp.year ?? "" }}
      models={models}
      parts={parts.parts}
      stats={{
        models: coverage.by_class.reduce((s, c) => s + c.models, 0),
        classes: coverage.by_class.length,
        parts: coverage.parts.reduce((s, c) => s + c.parts, 0),
        stocked: coverage.parts.reduce((s, c) => s + c.stocked, 0),
        markets: coverage.by_market.length,
        topMarkets: coverage.by_market.slice(0, 2).map(m => m.market).join(", "),
        sources: coverage.sources.length,
      }}
    />
  )
}
