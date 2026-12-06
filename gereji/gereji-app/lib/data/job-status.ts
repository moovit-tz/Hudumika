/**
 * Hudumika's job-card lifecycle (finance_job_cards.status) shown in the
 * standalone Gereji vocabulary its screens and badges were built around.
 * The full stage is still shown where it matters (the job card page).
 */
export type HudumikaStage = "received" | "diagnosing" | "awaiting_parts" | "in_progress" | "quality_check" | "ready" | "delivered" | "cancelled"
export type JobStatus = "pending" | "in_progress" | "awaiting_parts" | "completed" | "invoiced" | "cancelled"

export function uiStatus(stage: string, invoiced: boolean): JobStatus {
  if (stage === "cancelled") return "cancelled"
  if (invoiced) return "invoiced"
  switch (stage) {
    case "received": return "pending"
    case "awaiting_parts": return "awaiting_parts"
    case "ready":
    case "delivered": return "completed"
    default: return "in_progress" // diagnosing, in_progress, quality_check
  }
}

export const STAGE_LABEL: Record<HudumikaStage, string> = {
  received: "Received", diagnosing: "Diagnosing", awaiting_parts: "Awaiting parts", in_progress: "In progress",
  quality_check: "Quality check", ready: "Ready", delivered: "Delivered", cancelled: "Cancelled",
}

/** Next stages Hudumika accepts from each stage (gereji-crud.routes.ts JOB_CARD_TRANSITIONS). */
export const NEXT_STAGES: Record<HudumikaStage, HudumikaStage[]> = {
  received: ["diagnosing", "cancelled"],
  diagnosing: ["awaiting_parts", "in_progress", "cancelled"],
  awaiting_parts: ["in_progress", "cancelled"],
  in_progress: ["quality_check", "cancelled"],
  quality_check: ["ready", "in_progress", "cancelled"],
  ready: ["delivered", "cancelled"],
  delivered: [],
  cancelled: [],
}

export const ACTIVE_STAGES: HudumikaStage[] = ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check"]
