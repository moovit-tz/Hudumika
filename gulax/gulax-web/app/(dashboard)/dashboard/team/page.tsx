import "./team.css"
import { requirePermission } from "@/lib/require-permission"
import { auth } from "@/lib/auth"
import { listTeam } from "@/lib/data/team"
import { hudumikaWebUrl } from "@/components/ui/managed-in-hudumika"
import { buildPageMetadata } from "@/lib/seo"
import { TeamClient } from "./_team-client"

export const metadata = buildPageMetadata({
  title: "Team",
  description: "Team workspace in Gulax Multi-Industry Garage, Fleet & Asset Operations.",
  index: false,
})

export default async function TeamPage() {
  await requirePermission("view:team")
  const [session, members] = await Promise.all([
    auth(),
    listTeam().catch(() => []),
  ])

  const portalBase = hudumikaWebUrl()
  const hudumikaTeamUrl = portalBase
    ? `${portalBase}/nexushr/employees`
    : ""

  return (
    <TeamClient
      members={members}
      currentUserId={session?.user.id ?? null}
      hudumikaTeamUrl={hudumikaTeamUrl}
    />
  )
}
