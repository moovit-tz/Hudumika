"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ImagePlus } from "lucide-react"

/** Pull up to three freely licensed, representative photos from Wikimedia Commons. */
export function CommonsButton({ modelId }: { modelId: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState("")
  return (
    <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <button type="button" className="g-btn g-btn-outline" disabled={busy} onClick={async () => {
        setBusy(true); setMsg("")
        const res = await fetch(`/api/catalog/models/${modelId}/images/commons`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" })
        const d = await res.json().catch(() => ({}))
        setBusy(false)
        if (!res.ok) return setMsg(d.error ?? "Couldn't fetch photos")
        setMsg(d.added.length ? `Added ${d.added.length} licensed photo${d.added.length > 1 ? "s" : ""}` : "No freely licensed photo found")
        router.refresh()
      }}><ImagePlus size={15} /> {busy ? "Searching…" : "Find licensed photos"}</button>
      {msg && <span role="status" className="g-td-sm">{msg}</span>}
    </span>
  )
}
