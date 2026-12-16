"use client"
import { createContext, useContext } from "react"
import type { BusinessType } from "@/lib/business"

export type ModuleFlags = {
  marketplace: boolean
  insurance: boolean
  finance: boolean
  anga: boolean
  /** The paid Yard & Parking add-on. */
  yard: boolean
  /** The paid Wash Bays add-on. */
  wash: boolean
  /** The kind of business this workspace runs. */
  business: BusinessType
}

const ModuleContext = createContext<ModuleFlags>({
  marketplace: false,
  insurance: false,
  finance: false,
  anga: false,
  yard: false,
  wash: false,
  business: "garage",
})

export function ModuleProvider({
  modules,
  children,
}: {
  modules: ModuleFlags
  children: React.ReactNode
}) {
  return <ModuleContext.Provider value={modules}>{children}</ModuleContext.Provider>
}

export function useModules(): ModuleFlags {
  return useContext(ModuleContext)
}
