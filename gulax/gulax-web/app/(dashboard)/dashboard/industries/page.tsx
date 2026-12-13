import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Industries & Workspace Setup",
  description: "Configure built-in and custom industry packs, business modes, and verified payment destinations.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
