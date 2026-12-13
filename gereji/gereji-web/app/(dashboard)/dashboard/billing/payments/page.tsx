import { redirect } from "next/navigation"
import { buildPageMetadata } from "@/lib/seo"

/** Subscription payments are in Hudumika billing. */
export const metadata = buildPageMetadata({
  title: "Subscription Payments",
  description: "Redirect to Hudumika billing for workspace subscription invoices and payment receipts.",
  index: false,
})

export default function BillingPaymentsPage() { redirect("/dashboard/billing") }
