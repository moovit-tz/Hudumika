import { redirect } from "next/navigation"

/** Subscription payments are in Hudumika billing. */
export default function BillingPaymentsPage() { redirect("/dashboard/billing") }
