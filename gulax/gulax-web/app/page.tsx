import { redirect } from "next/navigation"
import { auth } from "@/lib/auth"
import { buildPageMetadata, SITE_NAME, SITE_TAGLINE, SITE_DESCRIPTION } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: { absolute: `${SITE_NAME} — ${SITE_TAGLINE}` },
  description: SITE_DESCRIPTION,
  index: true,
  canonical: "/",
})

/** Signed in → dashboard; otherwise straight into Ondi (see app/auth/ondi/route.ts). */
export default async function RootPage() {
  const session = await auth()
  redirect(session && !session.error ? "/dashboard" : "/auth/ondi?next=%2Fdashboard")
}
