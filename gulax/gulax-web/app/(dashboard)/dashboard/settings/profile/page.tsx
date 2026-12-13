import { getWorkspace } from "@/lib/data/workspace"
import { ManagedInHudumika, hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "My Profile",
  description: "My Profile workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

/** Name, email and photo are the person's Ondi identity, shared by every Hudumika app. */
export default async function ProfilePage() {
  const { user } = await getWorkspace()
  return (
    <main className="g-main">
      <div className="jc-page-head"><div className="jc-page-head-inner"><div>
        <h1 className="jc-page-title">My profile</h1>
        <p className="jc-page-sub">You sign in to Gulax with your Ondi account, so your profile is the same in every Hudumika app.</p>
      </div></div></div>
      <div className="g-card" style={{ maxWidth: 720, marginBottom: 16 }}>
        <div style={{ display: "flex", gap: 16, alignItems: "center" }}>
          {user?.avatarUrl
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={user.avatarUrl} alt="" width={64} height={64} style={{ borderRadius: "50%", objectFit: "cover" }} />
            : <div className="g-avatar" style={{ width: 64, height: 64, fontSize: 22 }} aria-hidden="true">{(user?.name ?? "?").slice(0, 1).toUpperCase()}</div>}
          <div>
            <div style={{ fontWeight: 800, fontSize: 18 }}>{user?.name ?? "—"}</div>
            <div className="g-td-muted">{user?.email ?? "—"}</div>
          </div>
        </div>
      </div>
      <ManagedInHudumika title="Change your name, email or photo" href={`${hudumikaWebUrl()}/profile`} action="Open my Hudumika account">
        Edits made there show up here the next time you sign in.
      </ManagedInHudumika>
    </main>
  )
}
