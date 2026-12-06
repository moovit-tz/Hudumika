/** New workspaces are created in Hudumika; people join through Ondi invitations. */
export async function POST() {
  return Response.json({ error: "Create your workspace in Hudumika, then sign in to Gereji with Ondi." }, { status: 410 })
}
