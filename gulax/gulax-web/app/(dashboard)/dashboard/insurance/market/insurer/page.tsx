import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { getProvider, listClaims, listDistributors, listProducts, listRequests, CLAIM_STATUS, STAGE } from "@/lib/data/insurance-market"
import { buildPageMetadata } from "@/lib/seo"
import InsurerClient from "./insurer-client"

export const metadata = buildPageMetadata({
  title: "Insurer desk",
  description: "Quote applicants, issue policies, settle claims and publish cover.",
  index: false,
})

export default async function InsurerSetupPage() {
  const [session, provider, products, auths, { received }, claims] = await Promise.all([auth(), getProvider(), listProducts(), listDistributors(), listRequests(), listClaims()])
  return (
    <>
      <Header title="Insurer desk" />
      <main className="g-main isx-main">
        <InsurerClient provider={provider} products={products} brokers={provider ? auths.filter(a => a.provider_tenant_id === provider.provider_tenant_id) : []} requests={received}
          claims={claims.filter(c => c.my_role === "insurer")} labels={{ stage: STAGE, claim: CLAIM_STATUS }} canManage={can(session?.user.role ?? "", "manage:insurance")} />
      </main>
    </>
  )
}
