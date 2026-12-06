import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/** Branches are Hudumika's tenant locations (/v1/gereji/branches). The oldest is the default. */
type ApiBranch = { id: string; name: string; code: string; type: string; city: string; country: string; created_at: string }
export type Branch = { id: string; name: string; code: string; type: string; address: string | null; phone: null; isDefault: boolean; isActive: true }

const toBranch = (b: ApiBranch, i: number): Branch => ({ id: b.id, name: b.name, code: b.code, type: b.type, address: b.city || null, phone: null, isDefault: i === 0, isActive: true })

export async function listBranches(): Promise<Branch[]> {
  const { branches } = await hudumika.get<{ branches: ApiBranch[] }>("/v1/gereji/branches")
  return branches.map(toBranch)
}
export async function createBranch(input: { name: string; address?: string | null }) {
  const { branch } = await hudumika.post<{ branch: ApiBranch }>("/v1/gereji/branches", { name: input.name, city: input.address?.trim() || "—" })
  return toBranch(branch, 1)
}
export async function updateBranch(id: string, input: { name?: string; address?: string | null }) {
  const { branch } = await hudumika.patch<{ branch: ApiBranch }>(`/v1/gereji/branches/${id}`, {
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.address ? { city: input.address } : {}),
  })
  return toBranch(branch, 1)
}
