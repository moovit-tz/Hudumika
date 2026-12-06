import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA aog-cases on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function GET(req: NextRequest) {
  return angaProxy(req, "GET", `/aog-cases`, 201)
}

export async function POST(req: NextRequest) {
  return angaProxy(req, "POST", `/aog-cases`, 201)
}
