import { describe, expect, it } from "vitest"
import { INDUSTRY_WORK, baseIndustry, industryWork, qualityChecks, workKind, workPlace } from "../lib/industry-work"
import { planFor, type StepFacts } from "../lib/job-plan"
import { checkName, applyOp } from "../lib/job-workflow"
import { inspectionResults, inspectionSheet } from "../lib/inspection-sheets"
import type { HudumikaStage } from "../lib/data/job-status"

const STAGES: HudumikaStage[] = ["received", "diagnosing", "awaiting_parts", "in_progress", "quality_check", "ready"]
const facts = (industry: string, over: Partial<StepFacts> = {}): StepFacts => ({
  industry, hasVehicle: true, hasCustomer: true, unitName: "Unit", isEquipment: industry !== "cars", fuelGauge: false,
  description: "x", diagnosis: "y", hasInspection: true, graded: 0, items: [{ id: "a", description: "Work" }], liveParts: 0, invoiced: false, ...over,
})

describe("work by industry", () => {
  it("gives every industry its kinds of work, safety and proof", () => {
    expect(Object.keys(INDUSTRY_WORK)).toHaveLength(13)
    for (const [key, w] of Object.entries(INDUSTRY_WORK)) {
      expect(w.kinds.length, key).toBeGreaterThanOrEqual(5)
      expect(new Set(w.kinds.map(k => k.key)).size, key).toBe(w.kinds.length)
      expect(w.safety.length, key).toBeGreaterThan(0)
    }
  })

  it("never repeats a check id inside one stage, for any kind or place", () => {
    for (const [industry, w] of Object.entries(INDUSTRY_WORK)) for (const kind of w.kinds) for (const place of ["site", "workshop"] as const) for (const stage of STAGES) {
      const ids = planFor(stage, facts(industry), { kind: kind.key, place, parts_on_order: false }).checks.map(c => c.id)
      expect(new Set(ids).size, `${industry}/${kind.key}/${place}/${stage}: ${ids}`).toBe(ids.length)
    }
  })

  it("follows the work: an aircon is commissioned and accepted on site, a car is road tested and collected", () => {
    const ac = { kind: "install", place: "site" as const }
    expect(planFor("quality_check", facts("ac"), ac).title).toBe("Commissioning")
    expect(planFor("quality_check", facts("ac"), ac).checks.map(c => c.id)).toContain("vacuum")
    expect(planFor("ready", facts("ac"), ac).checks.map(c => c.id)).toEqual(["invoice", "tidy", "accepted", "papers"])
    expect(planFor("received", facts("ac"), ac).checks.map(c => c.id)).not.toContain("inspection")
    const car = planFor("quality_check", facts("cars"), {})
    expect(car.checks.map(c => c.id)).toEqual(["test", "leaks", "levels", "clean"])
    expect(planFor("ready", facts("cars"), {}).checks.map(c => c.id)).toEqual(["invoice", "notified", "handed"])
  })

  it("asks for release to service on aircraft and the chief engineer on ships", () => {
    expect(qualityChecks("aviation", "service").map(c => c.id)).toContain("crs")
    expect(qualityChecks("ships", "repair").map(c => c.id)).toContain("chief")
    expect(qualityChecks("cars", "repair").map(c => c.id)).not.toContain("crs")
  })

  it("makes it safe before work and ticks the inspection report from the sheet", () => {
    expect(planFor("in_progress", facts("ev_storage"), {}).checks[0].id).toBe("hv")
    const inspect = planFor("quality_check", facts("trucks_trailers", { graded: 3 }), { kind: "inspect" })
    expect(inspect.checks.find(c => c.id === "findings")?.done).toBe(true)
  })

  it("treats jobs from before kinds as repairs where the industry works", () => {
    expect(workKind("generators", undefined).key).toBe("repair")
    expect(workPlace("generators", undefined)).toBe("site")
    expect(workPlace("generators", "overhaul")).toBe("workshop")
    expect(industryWork("drones")).toBe(INDUSTRY_WORK.aviation)
    expect(baseIndustry("solar_inverters")).toBe("ev_storage")
    expect(baseIndustry("cold_rooms")).toBe("ac")
    expect(industryWork("bicycles")).toBe(INDUSTRY_WORK.custom)
  })

  it("names ticks in the industry's words, and keeps the old names", () => {
    expect(checkName("quality_check", "test", "motorcycles")).toBe("Test ride passed: gears, brakes, steering")
    expect(checkName("quality_check", "crs", "aviation")).toBe("Released to service by a licensed engineer")
    expect(checkName("received", "handover")).toBe("Handover details logged")
    expect(applyOp({ checks: { ready: { handed: "x" } } }, { op: "work", kind: "service", place: "site" })).toEqual({ checks: { ready: { handed: "x" } }, kind: "service", place: "site" })
  })

  it("has an inspection sheet for every industry but cars, and reads both kinds", () => {
    expect(inspectionSheet("cars")).toBeNull()
    for (const key of Object.keys(INDUSTRY_WORK).filter(k => k !== "cars")) expect(inspectionSheet(key)?.sections.length, key).toBe(3)
    const r = inspectionResults({ points: { Filters: "critical", Fan: "ok" }, readings: { "Suction pressure (psi)": "68" }, underhood: { "Oil Condition": "attention" } })
    expect(r).toMatchObject({ ok: 1, attention: 1, critical: 1, total: 3 })
    expect(r.findings[0]).toEqual({ item: "Filters", status: "critical" })
    expect(r.readings).toEqual([["Suction pressure (psi)", "68"]])
  })
})
