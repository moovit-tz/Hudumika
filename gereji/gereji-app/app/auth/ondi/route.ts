import { signIn } from "@/lib/auth"

/**
 * The one entry into Ondi sign-in: Hudumika's Gereji tile, the proxy and the
 * home page all send the browser here. `next` must be a same-origin path, so
 * this can't be used to bounce a signed-in user to another site.
 */
export async function GET(request: Request) {
  const next = new URL(request.url).searchParams.get("next") ?? "/dashboard"
  const safe = next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/dashboard"
  await signIn("ondi", { redirectTo: safe })
}
