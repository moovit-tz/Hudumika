import fs from "node:fs"
import path from "node:path"
import { describe, expect, it } from "vitest"
import { buildPageMetadata, SITE_NAME } from "../lib/seo"
import robots from "../app/robots"
import sitemap from "../app/sitemap"
import manifest from "../app/manifest"

function walkTsx(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkTsx(full))
    else if (entry.name.endsWith(".tsx")) out.push(full)
  }
  return out
}

describe("SEO metadata, crawl directives & heading uniqueness", () => {
  const appDir = path.resolve(import.meta.dirname, "../app")
  const allTsx = walkTsx(appDir)
  const allPages = allTsx.filter((f) => path.basename(f) === "page.tsx")

  it("buildPageMetadata creates complete title, description, robots, openGraph & twitter tags", () => {
    const priv = buildPageMetadata({ title: "Job Cards", description: "Manage workshop job cards." })
    expect(priv.title).toBe("Job Cards")
    expect(priv.description).toBe("Manage workshop job cards.")
    expect(priv.robots).toMatchObject({ index: false, follow: false, nocache: true })
    expect(priv.openGraph?.title).toBe(`Job Cards | ${SITE_NAME}`)
    expect(priv.twitter?.title).toBe(`Job Cards | ${SITE_NAME}`)

    const pub = buildPageMetadata({
      title: { absolute: "Gulax — Operations" },
      description: "Public overview.",
      index: true,
      canonical: "/",
    })
    expect(pub.robots).toMatchObject({ index: true, follow: true, nocache: false })
    expect(pub.alternates?.canonical).toBe("/")
  })

  it("exposes robots.txt, sitemap.xml & web manifest for crawlers cleanly", () => {
    const r = robots()
    const rules = Array.isArray(r.rules) ? r.rules[0] : r.rules
    expect(rules.allow).toContain("/")
    expect(rules.disallow).toEqual(
      expect.arrayContaining(["/dashboard/", "/api/", "/auth/", "/book/", "/shared/", "/supplier/"]),
    )
    expect(r.sitemap).toMatch(/\/sitemap\.xml$/)

    const sm = sitemap()
    expect(sm.length).toBeGreaterThanOrEqual(1)
    expect(sm[0].url).toMatch(/^https?:\/\//)

    const mf = manifest()
    expect(mf.short_name).toBe(SITE_NAME)
    expect(mf.start_url).toBe("/")
  })

  it("ensures all 144 Next.js page routes export metadata or generateMetadata without 'use client'", () => {
    expect(allPages.length).toBeGreaterThanOrEqual(140)
    const missingMeta: string[] = []
    const clientPages: string[] = []

    for (const file of allPages) {
      const txt = fs.readFileSync(file, "utf8")
      const rel = path.relative(appDir, file).replace(/\\/g, "/")
      if (/^["']use client["']/m.test(txt)) clientPages.push(rel)
      if (!/export\s+(const\s+metadata|async\s+function\s+generateMetadata)/.test(txt)) {
        missingMeta.push(rel)
      }
    }

    expect(clientPages).toEqual([])
    expect(missingMeta).toEqual([])
  })

  it("prevents duplicate <h1> headings alongside <Header> across all routes and client modules", () => {
    const duplicates: string[] = []
    for (const file of allTsx) {
      const txt = fs.readFileSync(file, "utf8").replace(/\{\/\*[\s\S]*?\*\/\}/g, "")
      if (/<Header\b/.test(txt) && /<h1[\s>]/.test(txt)) {
        duplicates.push(path.relative(appDir, file).replace(/\\/g, "/"))
      }
    }
    expect(duplicates).toEqual([])
  })
})
