import { errorResponse, rawGet } from "@/lib/hudumika/client"

/** The invoice as a PDF, passed through from Hudumika's FinOps renderer. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return Response.json({ error: "Not found" }, { status: 404 })
  try { return await rawGet(`/v1/gulax/invoices/${id}/pdf`) } catch (e) { return errorResponse(e) }
}
