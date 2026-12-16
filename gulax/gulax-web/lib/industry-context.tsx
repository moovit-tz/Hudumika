"use client"
import { createContext, useContext, useMemo, useTransition } from "react"
import { useRouter } from "next/navigation"
import { INDUSTRY_COOKIE, unitWords, type UnitWords, type WorkspaceIndustry } from "./units"
import { equipmentType } from "./equipment-types"

type Ctx = {
  industries: WorkspaceIndustry[]
  /** The chosen industry; null = all of them. */
  active: string | null
  /** More than one industry, so records are labelled and the selector shows. */
  multi: boolean
  /** Words for what the current view lists ("aircon units", "vehicles", "units"). */
  words: UnitWords
  name: (key: string | null | undefined) => string
  choose: (key: string | null) => void
  pending: boolean
}

const IndustryContext = createContext<Ctx>({
  industries: [], active: null, multi: false, words: unitWords("cars"), name: k => equipmentType(k).label, choose: () => {}, pending: false,
})

export function IndustryProvider({ industries, active, children }: { industries: WorkspaceIndustry[]; active: string | null; children: React.ReactNode }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const value = useMemo<Ctx>(() => ({
    industries, active, multi: industries.length > 1, words: unitWords(active, industries), pending,
    name: key => industries.find(i => i.key === key)?.name ?? equipmentType(key).label,
    choose: key => {
      document.cookie = `${INDUSTRY_COOKIE}=${key ?? ""}; path=/; max-age=${key ? 31_536_000 : 0}; samesite=lax`
      start(() => router.refresh())
    },
  }), [industries, active, pending, router])
  return <IndustryContext.Provider value={value}>{children}</IndustryContext.Provider>
}

export const useIndustry = () => useContext(IndustryContext)
