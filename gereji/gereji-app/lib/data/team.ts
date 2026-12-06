import "server-only"
import { hudumika } from "@/lib/hudumika/client"
import { gerejiRoleFor } from "@/lib/auth"

/** The workspace's people (Hudumika users). Roles are assigned in Hudumika ▸ Workspace ▸ People. */
type ApiMember = { id: string; name: string | null; email: string | null; role: string; avatar_url: string | null; active: boolean; created_at: string; open_jobs: number }
export type Member = { id: string; name: string | null; email: string | null; hudumikaRole: string; role: string | null; avatarUrl: string | null; active: boolean; createdAt: string; openJobs: number }

export async function listTeam(): Promise<Member[]> {
  const { members } = await hudumika.get<{ members: ApiMember[] }>("/v1/gereji/team")
  return members.map(m => ({
    id: m.id, name: m.name, email: m.email, hudumikaRole: m.role, role: gerejiRoleFor(m.role), avatarUrl: m.avatar_url,
    active: m.active, createdAt: m.created_at, openJobs: m.open_jobs ?? 0,
  }))
}
