import { redirect } from "next/navigation"

export const metadata = { title: "New Hire", robots: { index: false } }

/** A new hire is a popup on the hire list now. */
export default async function NewHirePage({ searchParams }: { searchParams: Promise<{ asset?: string }> }) {
  const { asset } = await searchParams
  redirect(`/dashboard/hire?new=1${asset && /^[0-9a-f-]{36}$/i.test(asset) ? `&asset=${asset}` : ""}`)
}
