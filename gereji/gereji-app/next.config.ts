import type { NextConfig } from "next"

const nextConfig: NextConfig = {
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
