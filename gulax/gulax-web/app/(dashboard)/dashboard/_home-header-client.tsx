"use client"
import { signOut } from "next-auth/react"
import { LogOut } from "lucide-react"

export function HomeHeaderUser({ name, role }: { name: string; role: string }) {
  const initials = name.split(" ").map(n => n[0]).join("").toUpperCase().slice(0, 2) || "U"
  return (
    <div className="svc-hdr-user">
      <div className="svc-hdr-av">{initials}</div>
      <div className="svc-hdr-info">
        <div className="svc-hdr-name">{name}</div>
        <div className="svc-hdr-role">{role}</div>
      </div>
      <button
        type="button"
        className="svc-hdr-signout"
        onClick={() => signOut({ callbackUrl: "/login" })}
        title="Sign out"
      >
        <LogOut size={15} />
      </button>
    </div>
  )
}
