import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Sign In",
  description: "Sign in with your Ondi identity to open your Gulax garage and fleet workspace.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
