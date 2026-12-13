/** Roles are assigned in Hudumika ▸ Workspace ▸ People, so access is the same in every Hudumika app. */
export async function PATCH() {
  return Response.json({ error: "Change roles in Hudumika ▸ Workspace ▸ People." }, { status: 409 })
}
