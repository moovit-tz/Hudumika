import { Header } from "@/components/layout/header"
import { listAssets } from "@/lib/data/assets"
import { NewReminderForm } from "./new-reminder-form"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Send a reminder",
  description: "Send a reminder workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function NewReminderPage() {
  const assets = (await listAssets({ status: "active" })).filter(a => a.owner_customer_id)
  return (
    <>
      <Header title="Send a reminder" />
      <main className="g-main">
        <NewReminderForm assets={assets.map(a => ({ id: a.id, label: `${a.name}${a.registration_or_hull ? ` · ${a.registration_or_hull}` : ""} · ${a.permanent_code}`, customer_id: a.owner_customer_id!, owner: a.owner_name ?? "" }))} />
      </main>
    </>
  )
}
