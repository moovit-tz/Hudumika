/** Mirrors Hudumika's MANAGER-and-above gate on asset writes (owner = ADMIN/TENANT_ADMIN, admin = MANAGER). */
export const isAssetManager = (role: string | undefined) => role === "owner" || role === "admin" || role === "super_admin"
