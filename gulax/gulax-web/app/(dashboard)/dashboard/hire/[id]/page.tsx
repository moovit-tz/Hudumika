import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { getHireContract } from "@/lib/data/hire"
import { getMoneyAccounts } from "@/lib/data/financing"
import { listCustomers } from "@/lib/data/customers"
import { HudumikaError } from "@/lib/hudumika/client"
import { ContractView } from "./contract-view"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Hire contract",
  description: "Hire contract for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})

export default async function HireContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const data = await getHireContract(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!data) notFound()
  const session = await auth()
  const role = session?.user.role
  const manager = role === "owner" || role === "admin" || role === "super_admin"
  const c = data.contract
  const [accounts, customers] = await Promise.all([
    ["reserved", "out", "returned"].includes(c.status) ? getMoneyAccounts().then(r => r.accounts) : Promise.resolve([]),
    // The customer can only change on a reservation with no deposit held.
    c.status === "reserved" && Number(c.deposit_held ?? 0) <= 0 ? listCustomers().then(l => l.map(x => ({ id: x.id, name: x.name }))).catch(() => null) : Promise.resolve(null),
  ])

  return (
    <>
      <Header title={c.contract_number} />
      <main className="g-main hcx-main">
        <ContractView data={data} manager={manager} accounts={accounts} customers={customers} />
      </main>
    </>
  )
}
