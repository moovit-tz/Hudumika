"use client"

import { useLayoutEffect } from "react"
import { applyFont, applySkin, resolveFont, resolveSkin } from "@/lib/skin"

export function ThemeInit() {
  useLayoutEffect(() => {
    try {
      const theme = localStorage.getItem("theme")
      document.documentElement.dataset.theme = theme === "dark" ? "dark" : "light"
    } catch {
      document.documentElement.dataset.theme = "light"
    }
    applySkin(resolveSkin())
    applyFont(resolveFont())
  }, [])

  return null
}
