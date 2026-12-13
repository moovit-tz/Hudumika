import { auth } from "@/lib/auth"
import { redirect } from "next/navigation"
import { getCurrency } from "@/lib/get-currency"
import { GmsDashboard } from "./_gms-client"

export const metadata = { title: "Garage Management" }
export const dynamic = "force-dynamic"

export default async function GmsPage() {
  const session = await auth()
  if (!session) redirect("/login")
  const currency = await getCurrency()
  return <GmsDashboard currency={currency} role={session.user.role ?? "mechanic"} />
}
