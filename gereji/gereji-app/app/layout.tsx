import type { Metadata } from "next"
import { ThemeInit } from "./theme-init"
import { Geist } from "next/font/google"
import "./globals.css"
import "./globals-car-images.css"
import "./buildora-theme.css"
import "./veylix-polish.css"
import "./atmosphere.css"
import "./classic-3d.css"

const geist = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800", "900"],
  variable: "--font-geist-sans",
  display: "swap",
})

export const metadata: Metadata = {
  title: { default: "Gereji", template: "%s | Gereji" },
  description: "Garage Management System & Car Servicing Intelligence Platform",
  icons: {
    icon: [
      { url: "/gereji-icon.svg", type: "image/svg+xml" },
      { url: "/gereji-icon.svg", sizes: "512x512", type: "image/svg+xml" },
    ],
    apple: { url: "/gereji-icon.svg", sizes: "512x512", type: "image/svg+xml" },
    shortcut: "/gereji-icon.svg",
  },
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={geist.variable} suppressHydrationWarning>
      <body><ThemeInit />{children}</body>
    </html>
  )
}
