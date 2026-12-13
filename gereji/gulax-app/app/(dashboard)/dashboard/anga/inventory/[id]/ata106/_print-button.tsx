"use client"

export function PrintButton() {
  return (
    <div className="no-print" style={{ marginBottom: 24 }}>
      <button type="button" className="g-btn g-btn-outline" onClick={() => window.print()} style={{ fontSize: 13 }}>
        Print / Save as PDF
      </button>
    </div>
  )
}
