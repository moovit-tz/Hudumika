"use client"

import { useCallback, useEffect, useState } from "react"
import { parseInspection, type Workflow, type WorkflowOp, type Evidence } from "@/lib/job-workflow"

/**
 * The job's step workflow, shared by every tab (This step, Work items, Parts, Inspection, Notes),
 * so a tick or an upload shows everywhere at once. Each change is one small server call that
 * re-reads the latest JSON before writing (see lib/job-workflow-server.ts).
 */
export function useJobWorkflow(jobId: string, inspectionRaw: string | null) {
  const [wf, setWf] = useState<Workflow>(() => parseInspection(inspectionRaw).wf)
  useEffect(() => setWf(parseInspection(inspectionRaw).wf), [inspectionRaw])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  const apply = useCallback(async (op: WorkflowOp): Promise<boolean> => {
    setSaving(true); setError("")
    try {
      const res = await fetch(`/api/jobcards/${jobId}/workflow`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(op) })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? "Couldn't save that. Try again."); return false }
      setWf(d.workflow)
      return true
    } catch {
      setError("Network problem. Try again.")
      return false
    } finally {
      setSaving(false)
    }
  }, [jobId])

  const upload = useCallback(async (file: File, stage: string, target: string | null, caption?: string): Promise<Evidence | null> => {
    setSaving(true); setError("")
    try {
      const form = new FormData()
      form.set("file", file); form.set("stage", stage)
      if (target) form.set("target", target)
      if (caption) form.set("caption", caption)
      const res = await fetch(`/api/jobcards/${jobId}/evidence`, { method: "POST", body: form })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? "Couldn't upload that file"); return null }
      setWf(d.workflow)
      return d.evidence as Evidence
    } catch {
      setError("Upload failed. Check the connection and try again.")
      return null
    } finally {
      setSaving(false)
    }
  }, [jobId])

  const remove = useCallback(async (file: string): Promise<boolean> => {
    setSaving(true); setError("")
    try {
      const res = await fetch(`/api/jobcards/${jobId}/evidence/${file}`, { method: "DELETE" })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) { setError(d.error ?? "Couldn't remove that file"); return false }
      setWf(d.workflow)
      return true
    } finally {
      setSaving(false)
    }
  }, [jobId])

  return { wf, apply, upload, remove, saving, error, setError }
}

export type JobWorkflow = ReturnType<typeof useJobWorkflow>
export const evidenceUrl = (jobId: string, file: string) => `/api/jobcards/${jobId}/evidence/${file}`
