import type { MetadataRoute } from "next"
import { getSiteUrl } from "@/lib/seo"

export default function sitemap(): MetadataRoute.Sitemap {
  const base = getSiteUrl()
  return [
    {
      url: `${base}/`,
      lastModified: new Date("2026-12-12T00:00:00Z"),
      changeFrequency: "weekly",
      priority: 1,
    },
  ]
}
