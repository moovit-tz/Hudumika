import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { getWorkspace } from "@/lib/data/workspace"
import { getProvider, listApplications, listDealerAuths, listProducts } from "@/lib/data/finance-market"
import LenderClient from "./lender-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Lender desk",
  description: "Decide on loan applications, publish loans and manage the dealers who send you customers.",
  index: false,
})

export default async function LenderDeskPage() {
  const [session, ws, provider, products, auths, apps] = await Promise.all([auth(), getWorkspace(), getProvider(), listProducts(), listDealerAuths(), listApplications()])
  return (
    <>
      <Header title="Lender desk" />
      <main className="g-main isx-main">
        <LenderClient provider={provider} products={products} dealers={provider ? auths.filter(a => a.provider_tenant_id === provider.provider_tenant_id) : []} apps={apps.filter(a => !a.mine)}
          canDecide={can(session?.user.role ?? "", "manage:finance")} dealer={ws.business.type === "dealer"} />
      </main>
    </>
  )
}
