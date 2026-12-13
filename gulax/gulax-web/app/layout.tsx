import type { Metadata, Viewport } from "next"
import { ThemeInit } from "./theme-init"
import { Geist } from "next/font/google"
import {
  SITE_NAME,
  SITE_TAGLINE,
  SITE_DESCRIPTION,
  SITE_KEYWORDS,
  getSiteUrl,
} from "@/lib/seo"
import "./globals.css"
import "./globals-car-images.css"
import "./buildora-theme.css"
import "./veylix-polish.css"
import "./atmosphere.css"
import "./classic-3d.css"
import "./lists-flat.css"

const geist = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
  variable: "--font-geist-sans",
  display: "swap",
})

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#ffffff" },
    { media: "(prefers-color-scheme: dark)", color: "#0f172a" },
  ],
}

export const metadata: Metadata = {
  metadataBase: new URL(getSiteUrl()),
  applicationName: SITE_NAME,
  title: {
    default: `${SITE_NAME} — ${SITE_TAGLINE}`,
    template: `%s | ${SITE_NAME}`,
  },
  description: SITE_DESCRIPTION,
  keywords: SITE_KEYWORDS,
  authors: [{ name: "Hudumika" }],
  creator: "Hudumika",
  publisher: "Hudumika",
  robots: {
    index: false,
    follow: false,
  },
  openGraph: {
    title: `${SITE_NAME} — ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
    siteName: SITE_NAME,
    type: "website",
    locale: "en_US",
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
    title: `${SITE_NAME} — ${SITE_TAGLINE}`,
    description: SITE_DESCRIPTION,
    images: ["/gulax-icon.svg"],
  },
  icons: {
    icon: [
      { url: "/gulax-icon.svg", type: "image/svg+xml" },
      { url: "/gulax-icon.svg", sizes: "512x512", type: "image/svg+xml" },
    ],
    apple: { url: "/gulax-icon.svg", sizes: "512x512", type: "image/svg+xml" },
    shortcut: "/gulax-icon.svg",
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={geist.variable} suppressHydrationWarning>
      <body><ThemeInit />{children}</body>
    </html>
  )
}
