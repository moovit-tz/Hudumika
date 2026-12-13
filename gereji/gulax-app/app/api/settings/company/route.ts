/** Company name, contacts, country and logo are the Hudumika workspace's. */
export async function POST() {
  return Response.json({ error: "Company details are managed in your Hudumika workspace settings." }, { status: 409 })
}
