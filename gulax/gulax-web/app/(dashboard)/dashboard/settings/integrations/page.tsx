import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import IntegrationsClient from "./_page-client"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Apps & Integrations",
  description: "Connect Hudumika apps, manage business capabilities, and preview sandbox bundles in Gulax.",
  index: false,
})

export default async function IntegrationsPage() {
  const portalBase = hudumikaWebUrl() || (process.env.NEXT_PUBLIC_HUDUMIKA_WEB_URL ?? "http://localhost:5173").replace(/\/+$/, "")
  const axisUrl = `${portalBase}/nexushr/employees`

  return <IntegrationsClient axisUrl={axisUrl} />
}
