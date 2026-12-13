import { cache } from "react"
import { getWorkspace, currencyFor } from "@/lib/data/workspace"

export const getCurrency = cache(async (): Promise<string> => {
  try {
    return currencyFor((await getWorkspace()).company?.country)
  } catch {
    return "TZS"
  }
})
