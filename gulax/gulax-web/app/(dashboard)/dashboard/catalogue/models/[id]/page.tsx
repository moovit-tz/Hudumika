import { notFound } from "next/navigation"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { HudumikaError } from "@/lib/hudumika/client"
import { getModel } from "@/lib/data/catalog"
import { buildPageMetadata } from "@/lib/seo"
import ModelClient from "./model-client"

export const metadata = buildPageMetadata({
  title: "Model",
  description: "Model for part fitment, vehicle coverage, and catalogue imports in Gulax.",
  index: false,
})

export default async function ModelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound()
  const [session, d] = await Promise.all([auth(), getModel(id).catch(e => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e })])
  return <ModelClient m={d.model} images={d.images} compatible={d.compatible} incompatible={d.incompatible} canManage={!!session && can(session.user.role, "manage:jobcards")} />
}
