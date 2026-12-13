"use client"
import { createContext, useContext } from "react"

export type ModuleFlags = {
  marketplace: boolean
  insurance: boolean
  finance: boolean
  anga: boolean
}

const ModuleContext = createContext<ModuleFlags>({
  marketplace: false,
  insurance: false,
  finance: false,
  anga: false,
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
