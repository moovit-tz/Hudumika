import "server-only"
import { hudumika } from "@/lib/hudumika/client"

/**
 * Gulax customers are Hudumika's FinOps customers (/v1/customers), the same
 * records invoices, CRM and every other app use. Shape kept as the
 * standalone app's (camelCase) so its components didn't change.
 */
export type Customer = {
  id: string
  name: string
  email: string | null
  phone: string | null
  address: string | null
  notes: string | null
  createdAt: string | null
}

type ApiCustomer = { id: string; name: string; email?: string | null; phone?: string | null; address?: string | null; notes?: string | null; created_at?: string | null }

export const toCustomer = (c: ApiCustomer): Customer => ({
  id: c.id, name: c.name, email: c.email ?? null, phone: c.phone ?? null,
  address: c.address ?? null, notes: c.notes ?? null, createdAt: c.created_at ?? null,
})

/** Every customer, a page of 100 at a time (Hudumika's page-size cap). */
export async function listCustomers(search?: string): Promise<Customer[]> {
  const out: Customer[] = []
  for (let page = 1; page <= 50; page++) {
    const res = await hudumika.get<{ data: ApiCustomer[]; total_pages: number }>("/v1/customers", { search, page, page_size: 100 })
    out.push(...res.data.map(toCustomer))
    if (page >= res.total_pages) break
  }
  return out
}

export async function getCustomer(id: string): Promise<Customer | null> {
  try {
    const res = await hudumika.get<ApiCustomer | { data: ApiCustomer }>(`/v1/customers/${encodeURIComponent(id)}`)
    return toCustomer("data" in res ? res.data : res)
  } catch (e) {
    if ((e as { status?: number }).status === 404) return null
    throw e
  }
}

export type CustomerInput = { name: string; email?: string | null; phone?: string | null; address?: string | null; notes?: string | null }

const clean = (input: Partial<CustomerInput>) =>
  Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined && v !== ""))

export async function createCustomer(input: CustomerInput): Promise<Customer> {
  const res = await hudumika.post<ApiCustomer | { data: ApiCustomer }>("/v1/customers", clean(input))
  return toCustomer("data" in res ? res.data : res)
}

export async function updateCustomer(id: string, input: Partial<CustomerInput>): Promise<Customer> {
  const res = await hudumika.patch<ApiCustomer | { data: ApiCustomer }>(`/v1/customers/${encodeURIComponent(id)}`, clean(input))
  return toCustomer("data" in res ? res.data : res)
}

/** Archive (soft delete) in Hudumika; it keeps invoices and history and allows admins only. */
export async function archiveCustomer(id: string): Promise<void> {
  await hudumika.delete(`/v1/customers/${encodeURIComponent(id)}`)
}

/** What the CRM keeps about each customer (same customers rows as Gulax). Keyed by customer id. */
export type CustomerCrm = {
  id: string; category: string | null; account_status: string | null; contact_name: string | null; preferred_channel: string | null
  ref_code: string | null; officer_name: string | null; open_deals: number; open_value: number; deal_currency: string | null
  last_activity_at: string | null; last_activity_type: string | null; tags: { name: string; color: string }[] | null
}

export async function getCustomersCrm(): Promise<CustomerCrm[]> {
  const res = await hudumika.get<{ customers: CustomerCrm[] }>("/v1/gulax/customers/crm-summary")
  return res.customers
}
