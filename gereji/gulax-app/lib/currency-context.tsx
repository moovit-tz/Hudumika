"use client"

import { createContext, useContext } from "react"
import { formatCurrency } from "@/lib/utils"

const CurrencyContext = createContext<string>("TZS")

export function CurrencyProvider({ currency, children }: { currency: string; children: React.ReactNode }) {
  return <CurrencyContext.Provider value={currency}>{children}</CurrencyContext.Provider>
}

export function useCurrency() {
  const currency = useContext(CurrencyContext)
  return {
    currency,
    format: (amount: number) => formatCurrency(amount, currency),
  }
}
