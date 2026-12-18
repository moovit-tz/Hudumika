"use client"

import { useEffect } from "react"

export function FaviconSync({ url }: { url: string | null }) {
  useEffect(() => {
    if (!url) return
    // Replace all static app icon tags (including type="image/svg+xml" and sizes="512x512")
    // so the browser tab always renders the signed-in tenant's favicon.
    const existing = document.querySelectorAll<HTMLLinkElement>(
      'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]',
    )
    existing.forEach((el) => el.remove())

    for (const rel of ["icon", "shortcut icon", "apple-touch-icon"] as const) {
      const link = document.createElement("link")
      link.rel = rel
      link.href = url
      document.head.appendChild(link)
    }
  }, [url])
  return null
}
