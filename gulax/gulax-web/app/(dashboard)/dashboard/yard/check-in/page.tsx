import Link from "next/link"
import { notFound } from "next/navigation"
import { Header } from "@/components/layout/header"
import { listBranches } from "@/lib/data/branches"
import { getSpaces } from "@/lib/data/yard"
import { CheckIn } from "./check-in"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Yard Check-In",
  description: "Check a vehicle into a yard slot or wash bay queue with tariff assignment.",
  index: false,
})

export default async function CheckInPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const { branch } = await searchParams
  const current = (await listBranches()).find(b => b.id === branch)
  if (!current) notFound()
  return <><Header title="Vehicle check-in" /><main className="g-main">
    <Link className="g-btn g-btn-ghost" href={`/dashboard/yard?branch=${current.id}`}>← Yard &amp; wash · {current.name}</Link>
    <CheckIn branchId={current.id} spaces={await getSpaces(current.id)} />
  </main></>
}
