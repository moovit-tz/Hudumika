import { describe, it, expect } from "vitest"
import { normalizePN } from "@/lib/anga/pn-normalize"

describe("normalizePN", () => {
  it("matches the PRD M1.1 acceptance case: AN960-10 vs an960 10", () => {
    expect(normalizePN("AN960-10")).toBe(normalizePN("an960 10"))
  })

  it("uppercases and strips dashes and spaces", () => {
    expect(normalizePN("an960-10")).toBe("AN96010")
  })

  it("strips slashes and dots", () => {
    expect(normalizePN("123.45/B")).toBe("12345B")
  })

  it("is idempotent", () => {
    const once = normalizePN("AN960-10")
    expect(normalizePN(once)).toBe(once)
  })
})
