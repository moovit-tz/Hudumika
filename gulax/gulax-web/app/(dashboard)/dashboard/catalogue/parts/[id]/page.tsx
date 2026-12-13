import { notFound } from "next/navigation"
import { HudumikaError } from "@/lib/hudumika/client"
import { getPart } from "@/lib/data/catalog"
import { buildPageMetadata } from "@/lib/seo"
import PartClient from "./part-client"

export const metadata = buildPageMetadata({
  title: "Part",
  description: "Part for part fitment, vehicle coverage, and catalogue imports in Gulax.",
  index: false,
})

export default async function CataloguePartPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const d = await getPart(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e })
  return <PartClient d={d} />
}
