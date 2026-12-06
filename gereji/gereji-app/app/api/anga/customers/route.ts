import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA customers on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function GET(req: NextRequest) {
  return angaProxy(req, "GET", `/customers`, 201)
}

export async function POST(req: NextRequest) {
  return angaProxy(req, "POST", `/customers`, 201)
}
