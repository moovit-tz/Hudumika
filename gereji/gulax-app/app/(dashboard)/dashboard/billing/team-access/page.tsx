import { redirect } from "next/navigation"

/** Roles are managed with the team (Hudumika ▸ People). */
export default function TeamAccessPage() { redirect("/dashboard/team") }
