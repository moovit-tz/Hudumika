import type { Metadata } from "next"

export const SITE_NAME = "Gulax"
export const SITE_TAGLINE = "Multi-Industry Garage, Fleet & Asset Operations"
export const SITE_DESCRIPTION =
  "Gulax unites workshop job cards, spare-parts commerce, equipment hire, fleet & equipment service records, Cover insurance, and Capital finance on Hudumika."

export const SITE_KEYWORDS = [
  "Gulax",
  "Garage Management System",
  "Fleet Maintenance",
  "Fleet & Equipment",
  "Service Records",
  "Spare Parts Marketplace",
  "Equipment Hire",
  "Aviation MRO",
  "Hudumika",
]

export function getSiteUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SITE_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    process.env.AUTH_URL ??
    process.env.NEXTAUTH_URL ??
    "http://localhost:3000"
  try {
    return new URL(raw).origin
  } catch {
    return "http://localhost:3000"
  }
}

export type PageMetadataInput = {
  title: string | { absolute: string }
  description?: string
  index?: boolean
  canonical?: string
  keywords?: string[]
}

export function buildPageMetadata({
  title,
  description = SITE_DESCRIPTION,
  index = false,
  canonical,
  keywords,
}: PageMetadataInput): Metadata {
  const plainTitle =
    typeof title === "string"
      ? (title === SITE_NAME ? SITE_NAME : `${title} | ${SITE_NAME}`)
      : title.absolute

  return {
    title,
    description,
    ...(keywords ? { keywords } : {}),
    robots: {
      index,
      follow: index,
      nocache: !index,
    },
    openGraph: {
      title: plainTitle,
      description,
      siteName: SITE_NAME,
      type: "website",
      locale: "en_US",
      ...(canonical ? { url: canonical } : {}),
      images: [
        {
          url: "/gulax-icon.svg",
          width: 512,
          height: 512,
          alt: `${SITE_NAME} — ${SITE_TAGLINE}`,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: plainTitle,
      description,
      images: ["/gulax-icon.svg"],
    },
    ...(canonical ? { alternates: { canonical } } : {}),
  }
}
