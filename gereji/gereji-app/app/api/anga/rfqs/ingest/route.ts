import { NextRequest } from "next/server"
import { angaProxy } from "@/lib/hudumika/anga"

/** ANGA rfqs/ingest on Hudumika (/v1/gereji/anga). Tenant, role and quality gates are enforced there. */
export async function POST(req: NextRequest) {
  return angaProxy(req, "POST", `/rfqs`, 201)
}
