/** New workspaces are created in Hudumika; people join through Ondi invitations. */
export async function POST() {
  return Response.json({ error: "Create your workspace in Hudumika, then sign in to Gulax with Ondi." }, { status: 410 })
}
