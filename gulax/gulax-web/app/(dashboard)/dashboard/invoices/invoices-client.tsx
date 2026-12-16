"use client"

/** Invoices: one card. Tabs by what needs doing, search, and a list paged to the screen. */
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { DeskEmpty, DeskTable, DeskTabs, Two } from "@/components/market/desk"

export type InvoiceRow = { id: string; number: string; ref: string; customer: string; plate: string; vehicle: string; total: string; balance: string; status: string; badge: string; day: string; due: string; open: boolean }
type Tab = "open" | "paid" | "all"

export function InvoicesClient({ rows, owed, received, garage, action }: { rows: InvoiceRow[]; owed: string; received: string; garage: boolean; action?: ReactNode }) {
  const [tab, setTab] = useState<Tab>(rows.some(r => r.open) ? "open" : "all")
  const [q, setQ] = useState("")
  const find = q.trim().toLowerCase()
  const inTab = (t: Tab) => rows.filter(r => t === "all" || (t === "open" ? r.open : r.status === "Paid"))
  const shown = inTab(tab).filter(r => !find || [r.number, r.ref, r.customer, r.plate, r.vehicle].some(v => v.toLowerCase().includes(find)))
  return (
    <section className="g-card isx" aria-label="Invoices">
      <DeskTabs<Tab> label="Invoices" value={tab} onChange={setTab} tabs={[{ v: "open", l: "To be paid", n: inTab("open").length }, { v: "paid", l: "Paid", n: inTab("paid").length }, { v: "all", l: "All", n: rows.length }]}>
        <input className="g-input isx-search" type="search" placeholder={garage ? "Number, customer or plate" : "Number or customer"} aria-label="Search invoices" value={q} onChange={e => setQ(e.target.value)} />
        {action}
      </DeskTabs>
      <DeskTable<InvoiceRow> key={tab + find} rows={shown} rowKey={r => r.id} href={r => `/dashboard/invoices/${r.id}`}
        empty={<DeskEmpty art="marketplace" title={rows.length ? "Nothing matches" : "No invoices yet"} text={rows.length ? "Try another tab or clear the search." : garage ? "Invoices come from finished job cards." : "Every sale at the counter or in the marketplace makes one."} />}
        foot={rows.length > 0 && <span>Received {received} · still owed {owed}</span>}
        columns={[
          { head: "Invoice", cell: r => <Two a={r.number} b={r.ref || r.day} /> },
          { head: "Customer", cell: r => <span className="isx-clip" style={{ display: "block", color: "var(--g-text)" }}>{r.customer}</span> },
          ...(garage ? [{ head: "Vehicle", cls: "isx-col-md", cell: (r: InvoiceRow) => <Two a={r.plate || "—"} b={r.vehicle} /> }] : []),
          { head: "Total", cls: "num isx-col-sm", cell: r => r.total },
          { head: "Owed", cls: "num", cell: r => r.balance },
          { head: "Status", cls: "isx-keep", cell: r => <span className={`g-badge ${r.badge}`}>{r.status}</span> },
          { head: garage ? "Due" : "Date", cls: "isx-col-md", cell: r => garage ? r.due : r.day },
        ]} />
    </section>
  )
}

export const NewFromJob = () => <Link href="/dashboard/jobcards" className="g-btn g-btn-primary g-btn-sm" title="Invoices are made from a job card">Invoice a job card</Link>
