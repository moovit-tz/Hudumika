import { notFound, redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { RecordForm } from "@/components/ui/record-form"
import { getHireContract } from "@/lib/data/hire"
import { listCustomers } from "@/lib/data/customers"
import { HudumikaError } from "@/lib/hudumika/client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Edit reservation",
  description: "Edit reservation for Gulax equipment & fleet hire contracts, rate cards, and deposits.",
  index: false,
})

export default async function EditHireContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const data = await getHireContract(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) return null; throw e })
  if (!data) notFound()
  const c = data.contract
  if (c.status !== "reserved") redirect(`/dashboard/hire/${id}`)
  const depositHeld = Number(c.deposit_held ?? 0) > 0
  const customers = depositHeld ? [] : await listCustomers().catch(() => [])
  return (
    <>
      <Header title={`Edit ${c.contract_number}`} />
      <main className="g-main">
        <p style={{ color: "var(--g-text-muted)", fontSize: 13, maxWidth: 820 }}>
          {data.asset.name} · the rate stays as booked. The new period can&apos;t overlap another booking of this unit.
          {depositHeld ? " A deposit is held, so the customer can't change." : ""} Every change is kept in the contract&apos;s history.
        </p>
        <RecordForm
          endpoint={`/api/hire/contracts/${id}`}
          backHref={`/dashboard/hire/${id}`}
          backLabel="Back to contract"
          initial={{ ...c }}
          fields={[
            { name: "agreed_start", label: "Starts", type: "datetime", required: true },
            { name: "agreed_end", label: "Ends", type: "datetime", required: true },
            ...(depositHeld ? [] : [{ name: "customer_id", label: "Customer", type: "select" as const, required: true, options: customers.map(x => ({ value: x.id, label: x.name })) }]),
            { name: "notes", label: "Notes", type: "textarea" as const, wide: true },
          ]}
        />
      </main>
    </>
  )
}
