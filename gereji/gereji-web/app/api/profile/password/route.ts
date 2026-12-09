/** Gulax has no password of its own: sign-in is Ondi's. */
export async function PATCH() {
  return Response.json({ error: "Gulax uses your Ondi sign-in. Change your password in your Hudumika account security settings." }, { status: 409 })
}
