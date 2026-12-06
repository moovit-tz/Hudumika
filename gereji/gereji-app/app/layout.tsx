import type { Metadata } from "next"
import { ThemeInit } from "./theme-init"
import { Geist, Geist_Mono, Unbounded } from "next/font/google"
import "./globals.css"
import "./globals-car-images.css"
import "./buildora-theme.css"
import "./veylix-polish.css"

const geist = Geist({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-geist-sans",
  display: "swap",
})

const geistMono = Geist_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  variable: "--font-geist-mono",
  display: "swap",
})

const unbounded = Unbounded({
  subsets: ["latin"],
  weight: ["500", "600", "700", "800"],
  variable: "--font-unbounded",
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
    <html lang="en" className={`${geist.variable} ${geistMono.variable} ${unbounded.variable}`} suppressHydrationWarning>
      <body><ThemeInit />{children}</body>
    </html>
  )
}
