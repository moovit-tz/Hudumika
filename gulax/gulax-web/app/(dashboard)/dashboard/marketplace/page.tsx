import { auth } from "@/lib/auth"
import { MarketplaceHub } from "./_marketplace-hub"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Marketplace",
  description: "Shared multi-seller Parts & Equipment Marketplace in Gulax.",
  index: false,
})

export default async function MarketplacePage() {
  const session = await auth()
  // A garage buys here; only a shop or dealer has products of its own to manage.
  return <MarketplaceHub buyerName={session?.user?.name ?? ""} shop={["parts", "dealer"].includes(session?.user?.business ?? "")} />
}
