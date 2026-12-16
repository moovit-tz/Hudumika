import "server-only"
import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { can } from "@/lib/permissions"
import { getSettings } from "@/lib/data/settings"
import { Header } from "@/components/layout/header"
import { AddonArt, AddonButton, type AddonKey } from "./yard-addon"

const COPY: Record<AddonKey, { name: string; what: string }> = {
  yard: { name: "Yard & Parking", what: "Turn it on to map your bays, check vehicles in and charge for parking." },
  wash: { name: "Wash Bays", what: "Turn it on to take wash bookings, run your lanes and bill each wash." },
}

/** Which of the two add-ons are on. Both, if Hudumika can't be reached: the page then shows its own error. */
export async function addonsOn(): Promise<Record<AddonKey, boolean>> {
  try { const { yard, wash } = (await getSettings()).modules; return { yard, wash } } catch { return { yard: true, wash: true } }
}

/** Shows the page when one of its add-ons is on; otherwise offers to turn them on, price first. */
export async function AddonGate({ needs, children }: { needs: AddonKey[]; children: React.ReactNode }) {
  const session = await auth()
  if (!session) redirect("/login")
  const on = await addonsOn()
  if (needs.some(k => on[k])) return <>{children}</>
  const canChange = can(session.user.role, "view:settings")
  return (
    <>
      <Header title={needs.map(k => COPY[k].name).join(" and ")} />
      <main className="g-main">
        <div className={`g-card yad-gate${needs.length > 1 ? " is-pair" : ""}`}>
          {needs.map(k => (
            <section key={k}>
              <AddonArt addon={k} size={needs.length > 1 ? 120 : 150} />
              <h2>{COPY[k].name} is off</h2>
              <p>{canChange ? `${COPY[k].what} You'll see the price before you pay. Anything you set up before is still here.` : "Ask a workspace admin to turn it on."}</p>
              {canChange && <AddonButton addon={k} className="g-btn g-btn-primary">See price and turn on</AddonButton>}
            </section>
          ))}
        </div>
      </main>
    </>
  )
}
