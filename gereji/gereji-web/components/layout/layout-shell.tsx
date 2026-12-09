"use client"

import { usePathname } from "next/navigation"

export function LayoutShell({ children }: { children: React.ReactNode }) {
  const path = usePathname()
  // pages where TopNav is hidden — remove its height from the layout offset
  const noTopNav = path === "/dashboard"
  return (
    <div className={`g-layout${noTopNav ? " g-layout-no-topnav" : ""}`}>
      {children}
    </div>
  )
}
