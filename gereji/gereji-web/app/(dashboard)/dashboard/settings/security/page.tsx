import { ManagedInHudumika, hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "Security",
  description: "Security workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

/** Gulax has no password of its own: sign-in, password and two-step verification are Ondi's. */
export default function SecurityPage() {
  return (
    <main className="g-main">
      <div className="jc-page-head"><div className="jc-page-head-inner"><div>
        <h1 className="jc-page-title">Security</h1>
        <p className="jc-page-sub">You sign in with Ondi. Your password, two-step verification and signed-in devices are managed there, once, for every Hudumika app.</p>
      </div></div></div>
      <ManagedInHudumika title="Password and two-step verification" href={`${hudumikaWebUrl()}/profile`} action="Open account security">
        Changing your password there signs you out of other devices as Hudumika&apos;s security settings say.
      </ManagedInHudumika>
    </main>
  )
}
