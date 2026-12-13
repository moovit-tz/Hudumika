import { redirect } from "next/navigation"
import { Header } from "@/components/layout/header"
import { auth } from "@/lib/auth"
import { can } from "@/lib/permissions"
import { listProducts, listCategories, getPosConfig, listOrders } from "@/lib/data/store"
import { listCustomers } from "@/lib/data/customers"
import { listInvoices, OPEN_INVOICE_STATUSES } from "@/lib/data/invoices"
import { gulaxApi } from "@/lib/hudumika/gulax-api"
import { PosClient } from "./pos-client"
import { buildPageMetadata } from "@/lib/seo"

type ApiCatalogService = {
  id: string
  industry_key: string
  service_code: string
  category: string
  name: string
  unit_label: string
  currency: string
  default_price: number
}

/** Every product on sale, a page of 200 at a time (the API's page limit). */
async function allActiveProducts() {
  const out: Awaited<ReturnType<typeof listProducts>> = []
  for (let offset = 0; offset < 5000; offset += 200) {
    const page = await listProducts({ status: "active", limit: 200, offset })
    out.push(...page)
    if (page.length < 200) break
  }
  return out
}

export const metadata = buildPageMetadata({
  title: "POS",
  description: "POS: sell parts and services at the counter and take payments on invoices, posted to FinOps.",
  index: false,
})
export const dynamic = "force-dynamic"

export default async function PosPage() {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:marketplace")) redirect("/dashboard")
  const [products, categories, config, customers, invoices, orders, serviceRes] = await Promise.all([
    allActiveProducts(),
    listCategories().catch(() => []),
    getPosConfig().catch(() => ({ tax: null })),
    listCustomers().catch(() => []),
    listInvoices().catch(() => []),
    listOrders({ limit: 200 }).catch(() => []),
    gulaxApi.get<{ services: ApiCatalogService[] }>("/v1/gulax/services?active_only=true").catch(() => ({ services: [] })),
  ])
  // Money owed at the counter: workshop invoices and earlier store sales not yet paid in full.
  const owed = [
    ...invoices.filter(i => OPEN_INVOICE_STATUSES.includes(i.status) && i.status !== "Draft" && i.balance > 0)
      .map(i => ({ id: i.id, number: i.number, customer: i.customerName, plate: i.plate, balance: i.balance, currency: i.currency })),
    ...orders.filter(o => o.status !== "cancelled" && o.balance > 0)
      .map(o => ({ id: o.invoiceId, number: o.invoiceNumber ? `${o.invoiceNumber} · ${o.orderNumber}` : o.orderNumber, customer: o.customerName, plate: null, balance: o.balance, currency: o.currency })),
  ].filter((x, i, all) => all.findIndex(y => y.id === x.id) === i)
  return (
    <>
      <Header title="POS" />
      <main className="g-main pox-main" style={{ maxWidth: "none" }}>
        <PosClient
          products={products.map(p => ({ id: p.id, name: p.name, sku: p.sku, brand: p.brand, price: p.price, stock: p.stock, unit: p.unit, category: p.categoryName, thumbnail: p.thumbnail, currency: p.currency }))}
          services={(serviceRes.services ?? []).map(s => ({ id: s.id, name: s.name, code: s.service_code, category: s.category, industryKey: s.industry_key, price: Number(s.default_price), unit: s.unit_label || "service", currency: s.currency || "TZS" }))}
          categories={categories.filter(c => c.isActive).map(c => c.name)}
          tax={config.tax}
          customers={customers.map(c => ({ id: c.id, name: c.name, phone: c.phone ?? null }))}
          openInvoices={owed}
        />
      </main>
    </>
  )
}
