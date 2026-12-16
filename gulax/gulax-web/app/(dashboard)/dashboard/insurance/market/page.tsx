import { redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { businessHome } from "@/lib/business"
import { getWorkspace } from "@/lib/data/workspace"
import { listRequests, listClaims, REQUEST_STATUS, STAGE, CLAIM_STATUS } from "@/lib/data/insurance-market"
import { InsuranceMarketClient } from "./_insurance-market-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Insurance marketplace",
  description: "Compare cover from licensed insurers for your business, stock and equipment.",
  index: false,
})

export default async function InsuranceMarketPage() {
  const [session, ws] = await Promise.all([auth(), getWorkspace()])
  const type = ws.business.type
  // An insurer's applicants are on its own desk.
  if (type === "insurance") redirect(businessHome(type))
  const [{ originated }, claims] = await Promise.all([listRequests(), listClaims()])
  return (
    <>
      <Header title="Insurance marketplace" />
      <main className="g-main isx-main">
        <InsuranceMarketClient requests={originated} claims={claims} canApply={can(session?.user.role ?? "", "manage:insurance") && type !== "finance"} dealer={type === "dealer"}
          labels={{ request: REQUEST_STATUS, stage: STAGE, claim: CLAIM_STATUS }} />
      </main>
    </>
  )
}
