import type { NextConfig } from "next"
import path from "node:path"

const nextConfig: NextConfig = {
  // A self-contained server for the deploy image (deploy/contabo/Dockerfile, target gulax).
  output: "standalone",
  // gulax-web has its own lockfile and node_modules; without this Turbopack guesses the monorepo root
  // (two lockfiles) and treats the whole repo as its project.
  turbopack: { root: path.resolve(__dirname) },
  // Tenant logos come from Hudumika as API-relative paths (/v1/public/tenant-logo/…); proxy them so they load on Gulax's own origin.
  async rewrites() {
    const api = (process.env.HUDUMIKA_API_URL ?? "http://127.0.0.1:3001").replace(/\/+$/, "")
    return [{ source: "/v1/public/tenant-logo/:path*", destination: `${api}/v1/public/tenant-logo/:path*` }]
  },
  async redirects() {
    return [{
      source: "/dashboard/invoices/new",
      has: [{ type: "query", key: "type", value: "quote" }],
      destination: "/dashboard/estimates/new",
      permanent: false,
    }]
  },
  experimental: {
    serverActions: { allowedOrigins: ["localhost:3000"] },
  },
  images: {
    remotePatterns: [
      { protocol: "https", hostname: "**.uploadthing.com" },
      { protocol: "https", hostname: "utfs.io" },
      { protocol: "https", hostname: "logo.clearbit.com" },
      { protocol: "https", hostname: "cdn.jsdelivr.net" },
      { protocol: "https", hostname: "cdn.imagin.studio" },
      { protocol: "https", hostname: "images.unsplash.com" },
      { protocol: "https", hostname: "www.carlogos.org" },
    ],
  },
}

export default nextConfig
