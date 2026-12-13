"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Layers } from "lucide-react"

/** Install the generic starter diagrams (idempotent on the server). */
export function InstallStarters() {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState("")
  return (
    <span style={{ display: "inline-flex", gap: 10, alignItems: "center" }}>
      <button type="button" className="g-btn g-btn-outline" disabled={busy} onClick={async () => {
        setBusy(true); setMsg("")
        const r = await fetch("/api/diagrams/starters", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
        const d = await r.json().catch(() => ({}))
        setBusy(false)
        setMsg(r.ok ? (d.installed.length ? `Installed ${d.installed.length}` : "Already installed") : d.error ?? "Couldn't install")
        router.refresh()
      }}><Layers size={15} /> {busy ? "Installing…" : "Starter diagrams"}</button>
      {msg && <span role="status" className="g-td-sm">{msg}</span>}
    </span>
  )
}
