"use client"

import { useEffect } from "react"

export function FaviconSync({ url }: { url: string | null }) {
  useEffect(() => {
    if (!url) return
    let link = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (!link) {
      link = document.createElement("link")
      link.rel = "icon"
      document.head.appendChild(link)
    }
    link.href = url
  }, [url])
  return null
}
