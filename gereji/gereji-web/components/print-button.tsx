"use client"

import { Printer } from "lucide-react"

/** Opens the browser's print dialog; choose "Save as PDF" there to download the report. */
export function PrintButton({ label = "Print or save as PDF" }: { label?: string }) {
  return (
    <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => window.print()}>
      <Printer size={14} /> {label}
    </button>
  )
}
