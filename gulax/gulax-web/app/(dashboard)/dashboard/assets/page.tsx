import "./assets.css"
import { auth } from "@/lib/auth"
import { listAssets, ASSET_CLASSES, METER_LABEL } from "@/lib/data/assets"
import { isAssetManager } from "./roles"
import { buildPageMetadata } from "@/lib/seo"
import { AssetsClient } from "./_assets-client"

export const metadata = buildPageMetadata({
  title: "Fleet & Equipment",
  description: "Fleet & equipment service records: identity, meters, components, costs and history for each machine.",
  index: false,
})

export default async function AssetsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; class?: string; status?: string }>
}) {
  const industry = undefined /* Not filtered by the industry selector: this list covers the whole business. */
  const [sp, session, assets] = await Promise.all([
    searchParams,
    auth(),
    listAssets({ industry }).catch(() => []),
  ])

  const manager = isAssetManager(session?.user.role)

  return (
    <AssetsClient
      key={industry ?? "all"}
      assets={assets}
      isManager={manager}
      assetClasses={ASSET_CLASSES}
      meterLabels={METER_LABEL}
      initialQuery={sp.q ?? ""}
      initialClass={sp.class ?? ""}
      initialStatus={sp.status ?? ""}
    />
  )
}
