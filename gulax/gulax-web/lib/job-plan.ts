import type { HudumikaStage } from "@/lib/data/job-status"
import type { Workflow } from "@/lib/job-workflow"
import { handoverChecks, industryWork, qualityChecks, stageGoal, workKind, workPlace, type WorkCheck } from "@/lib/industry-work"

/**
 * The checks for a job card's current stage and where the job goes once they are done, for its
 * industry, kind of work and place. Some are read from the job itself ("auto"), the rest are
 * ticked by staff. Client-safe and pure.
 */

export type StepAction = "item" | "part" | "invoice" | "actions" | "edit"

export type StepCheck = {
  id: string
  label: string
  hint?: string
  kind: "auto" | "manual" | "choice"
  done: boolean
  /** Shown but not needed to move on. */
  optional?: boolean
  action?: { label: string; run: StepAction }
  /** Proof can be attached to this check (photo/video/report). */
  proof?: boolean
}

export type StepFacts = {
  industry: string
  hasVehicle: boolean
  hasCustomer: boolean
  /** "Aircon unit", "Vehicle"… */
  unitName: string
  isEquipment: boolean
  fuelGauge: boolean
  description: string | null
  diagnosis: string | null
  /** The check-in (checklist, fuel, damage) or any inspection was recorded. */
  hasInspection: boolean
  /** Points graded on the industry's inspection sheet. */
  graded: number
  items: { id: string; description: string }[]
  liveParts: number
  invoiced: boolean
}

export type StepPlan = { checks: StepCheck[]; next: HudumikaStage | null; title?: string; goal: string }

const DIAGNOSIS = {
  repair: "Diagnosis written", service: "What is due written down", inspect: "What will be inspected written down",
  install: "Site measurements and power supply written down", finish: "Damage and method written down",
} as const

export function planFor(stage: HudumikaStage, f: StepFacts, wf: Workflow): StepPlan {
  const work = industryWork(f.industry), { flow } = workKind(f.industry, wf.kind), place = workPlace(f.industry, wf.kind, wf.place)
  const site = place === "site"
  const ticked = (id: string) => Boolean(wf.checks?.[stage]?.[id])
  const manual = (id: string, label: string, hint?: string, proof = true): StepCheck => ({ id, label, hint, kind: "manual", done: ticked(id), proof })
  const toCheck = (c: WorkCheck): StepCheck => ({ ...manual(c.id, c.label, c.hint, !c.noProof), ...(c.optional ? { optional: true } : {}) })
  const step = (checks: StepCheck[], next: HudumikaStage | null): StepPlan => ({ ...stageGoal(stage, flow, place), checks, next })

  switch (stage) {
    case "received":
      return step([
        { id: "who", label: `${f.unitName} and customer recorded`, kind: "auto", done: f.hasVehicle && f.hasCustomer, action: { label: "Edit job card", run: "edit" } },
        { id: "complaint", label: flow === "repair" ? "Customer's complaint written down" : "What the customer wants written down", kind: "auto", done: Boolean(f.description?.trim()), action: { label: "Edit job card", run: "edit" } },
        // Nothing is there to check in before a new unit is fitted, and on site it is seen on arrival.
        ...(flow === "install" ? [] : [{
          id: "inspection", label: site ? "Condition on arrival recorded" : "Check-in inspection done", hint: f.fuelGauge ? "Checklist, fuel level and damage map" : "Checklist and damage map", kind: "auto" as const,
          done: f.hasInspection, optional: site, action: { label: "Do inspection", run: "edit" as const }, proof: true,
        }]),
        manual("handover", site ? "Visit time, access and contact person agreed" : f.isEquipment ? "Keys and accessories logged with the customer" : "Keys and belongings logged with the customer", undefined, !site),
      ], "diagnosing")

    case "diagnosing": {
      const scan = (wf.evidence ?? []).some(e => e.stage === "diagnosing" && e.target === "scan")
      const readings = flow === "repair" || flow === "service"
      return step([
        { id: "diagnosis", label: DIAGNOSIS[flow], hint: readings ? `Worth noting: ${work.readings.charAt(0).toLowerCase()}${work.readings.slice(1)}` : undefined, kind: "auto", done: Boolean(f.diagnosis?.trim()), optional: flow === "service", action: { label: flow === "repair" ? "Write diagnosis" : "Write it", run: "edit" } },
        ...(readings ? [{ id: "scan", label: work.report.label, hint: work.report.hint, kind: "auto" as const, done: scan, optional: true, proof: true }] : []),
        { id: "quoted", label: "Work and parts added to the job", kind: "auto", done: f.items.length > 0, action: { label: "Add item", run: "item" } },
        manual("approved", "Customer approved the work and price", "Send a supplementary estimate from Actions if they need it in writing", false),
        { id: "parts", label: flow === "install" ? "Waiting for equipment or materials?" : "Waiting for parts from a supplier?", hint: "Decides the next step: Awaiting parts, or straight to In progress", kind: "choice", done: wf.parts_on_order !== undefined },
      ], wf.parts_on_order === undefined ? null : wf.parts_on_order ? "awaiting_parts" : "in_progress")
    }

    case "awaiting_parts":
      return step([
        manual("arrived", flow === "install" ? "Equipment and materials have arrived" : "All ordered parts have arrived", "Attach the delivery note or a photo if you have one"),
        { id: "issued", label: "Parts issued from stock to this job", hint: "Not needed for parts bought outside stock", kind: "auto", done: f.liveParts > 0, optional: true, action: { label: "Issue part", run: "part" } },
      ], "in_progress")

    case "in_progress":
      return step([
        ...work.safety.map(toCheck),
        ...(f.items.length === 0
          ? [{ id: "none", label: "Add the work being done", kind: "auto" as const, done: false, action: { label: "Add item", run: "item" as const } }]
          : f.items.map(it => {
              const id = `line:${it.id}`
              return manual(id, `Done: ${it.description}`, wf.proof_required?.[id] ? "Needs proof before it can be ticked" : undefined)
            })),
      ], "quality_check")

    case "quality_check":
      return step(qualityChecks(f.industry, wf.kind).map(c => c.id === "findings"
        ? { id: c.id, label: c.label, hint: c.hint, kind: "auto", done: f.graded > 0, action: { label: "Open inspection", run: "edit" }, proof: true }
        : toCheck(c)), "ready")

    case "ready":
      return step([
        { id: "invoice", label: "Invoice created", kind: "auto", done: f.invoiced, action: { label: "Create invoice", run: "invoice" } },
        ...handoverChecks(f.industry, wf.kind, place).map(toCheck),
      ], "delivered")

    default:
      return { goal: "", next: null, checks: [] }
  }
}
