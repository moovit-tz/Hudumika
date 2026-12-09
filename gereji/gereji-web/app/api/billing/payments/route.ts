/** Subscription payments are Hudumika billing's. */
export async function GET() {
  return Response.json({ error: "Your plan and payments are in Hudumika ▸ Billing." }, { status: 410 })
}
