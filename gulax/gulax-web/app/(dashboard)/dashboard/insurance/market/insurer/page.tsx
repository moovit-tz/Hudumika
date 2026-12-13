import { Header } from "@/components/layout/header"
import { getProvider, listProducts, listDistributors } from "@/lib/data/insurance-market"
import { buildPageMetadata } from "@/lib/seo"
import InsurerClient from "./insurer-client"

export const metadata = buildPageMetadata({
  title: "Insurer set-up",
  description: "Insurer set-up workspace for Gulax Cover underwriting, policies, and claims.",
  index: false,
})

export default async function InsurerSetupPage() {
  const [provider, products, auths] = await Promise.all([getProvider(), listProducts(), listDistributors()])
  const mine = provider ? auths.filter(a => a.provider_tenant_id === provider.provider_tenant_id) : []
  const forMe = auths.filter(a => !mine.includes(a))
  return (
    <>
      <Header title="Insurer set-up" />
      <main className="g-main isx-main">
        <InsurerClient provider={provider} products={products} mine={mine} forMe={forMe} />
      </main>
    </>
  )
}
