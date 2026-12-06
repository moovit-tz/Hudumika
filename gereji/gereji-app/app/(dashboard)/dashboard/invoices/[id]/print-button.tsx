"use client"

import { Printer } from "lucide-react"

export function PrintButton() {
  return (
    <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => window.print()}>
      <Printer size={14} /> Print
    </button>
  )
}
