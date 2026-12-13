import { buildPageMetadata } from "@/lib/seo"
import PageClient from "./_page-client"

export const metadata = buildPageMetadata({
  title: "Register Vehicle",
  description: "Add a vehicle registration plate, VIN, make/model, mileage, and owner link.",
  index: false,
})

export default function Page() {
  return <PageClient />
}
