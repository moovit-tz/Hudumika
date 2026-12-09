/** Password resets are Ondi's. */
export async function POST() {
  return Response.json({ error: "Reset your password from the Ondi sign-in page." }, { status: 410 })
}
