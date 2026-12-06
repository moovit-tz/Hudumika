import { requirePermission } from "@/lib/require-permission"
import { getWorkspace } from "@/lib/data/workspace"
import { ManagedInHudumika, hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"

export const metadata = { title: "Billing" }

/** Gereji is part of the workspace's Hudumika subscription; plans and payments live in Hudumika billing. */
export default async function BillingPage() {
  await requirePermission("view:billing")
  const { company } = await getWorkspace()
  return (
    <main className="g-main">
      <div className="jc-page-head"><div className="jc-page-head-inner"><div>
        <h1 className="jc-page-title">Billing</h1>
        <p className="jc-page-sub">Gereji is included in your Hudumika plan: one subscription, one invoice.</p>
      </div></div></div>
      <div className="bld-kpi-grid" style={{ maxWidth: 720 }}>
        <div className="bld-kpi-card"><div className="bld-kpi-head">Current plan</div><div className="bld-kpi-val" style={{ textTransform: "capitalize" }}>{company?.plan?.replace(/-/g, " ") ?? "—"}</div><div className="bld-kpi-foot">{company?.name}</div></div>
      </div>
      <ManagedInHudumika title="Plan, invoices and payment method" href={`${hudumikaWebUrl()}/workspace/billing`} action="Open Hudumika billing">
        Upgrades, add-ons (such as ANGA aviation parts), receipts and payment methods are all in Hudumika billing.
      </ManagedInHudumika>
    </main>
  )
}
