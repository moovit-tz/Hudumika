import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"

/** Signed in → dashboard; otherwise straight into Ondi (see app/auth/ondi/route.ts). */
export default async function RootPage() {
  const session = await auth()
  redirect(session && !session.error ? "/dashboard" : "/auth/ondi?next=%2Fdashboard")
}
