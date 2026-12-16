import { redirect } from "next/navigation"

export const metadata = { title: "Edit Hire", robots: { index: false } }

/** Editing a reservation is a popup on the contract now. */
export default async function EditHireContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  redirect(`/dashboard/hire/${id}`)
}
