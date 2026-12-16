import type { DefaultSession } from "next-auth"
import type { BusinessType } from "@/lib/business"

declare module "next-auth" {
  interface Session {
    user: DefaultSession["user"] & {
      id: string
      role: string
      companyId: string
      companyName: string
      companySlug: string
      /** The Hudumika workspace logo (a URL, never inline base64). */
      companyLogo: string | null
      /** The kind of business this workspace runs (lib/business.ts). Missing = Hudumika didn't answer. */
      business?: BusinessType
    }
    /** "RefreshFailed" once the Ondi token can't be renewed: the proxy sends the user back through sign-in. */
    error?: string
    /** When the Ondi access token expires (epoch s). */
    expiresAt?: number
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    role?: string
    hudumikaRole?: string
    companyId?: string
    companyName?: string
    companySlug?: string
    companyLogo?: string | null
    business?: BusinessType
    /** Ondi tokens: server-side only, never copied into the session the browser sees. */
    accessToken?: string
    refreshToken?: string
    expiresAt?: number
    error?: string
  }
}

export type UserRole = "super_admin" | "owner" | "admin" | "mechanic" | "receptionist"

export type JobStatus = "pending" | "in_progress" | "completed" | "invoiced" | "cancelled"

export type InvoiceStatus = "draft" | "sent" | "paid" | "overdue" | "cancelled"

export type SupplierStatus = "pending" | "active" | "suspended"
