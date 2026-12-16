"use client"

/** The shared marketplace: browse every seller, follow what you bought and sold, and agree prices. One card, paged to fit. */
import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { Package, ShoppingCart } from "lucide-react"
import { Header } from "@/components/layout/header"
import { DeskEmpty, DeskPager, DeskTabs, Two, useSize } from "@/components/market/desk"
import { Popup } from "@/components/market/shelf"
import { Field, Select, Text } from "@/components/market/action-form"
import { Checkout, type CartLine } from "./_checkout"
import { OrderPopup, orderSteps } from "./_order-popup"
import { day, money, num, orderStage, paymentState, rfqState, send, type JobCard, type Listing, type Order, type Page, type Rfq, type Side } from "./_market"
import "./marketplace-hub.css"

type Tab = "browse" | "buyer" | "seller" | "rfqs"
const CARD_W = 236, CARD_H = 208, GAP = 12, HEAD_H = 38, ROW_H = 60

/** A page of results that follows the size of its box. `key` changes send it back to page one. */
function usePaged<T>(key: string, per: number, load: (page: number, per: number) => Promise<{ rows: T[]; page: Page }>) {
  const [at, setAt] = useState({ key: "", page: 0 })
  const page = at.key === key ? at.page : 0
  const [data, setData] = useState<{ key: string; rows: T[]; page: Page } | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    if (per < 1) return
    let gone = false
    const t = setTimeout(() => load(page + 1, per).then(d => { if (!gone) { setData({ key, ...d }); setError("") } }).catch(e => { if (!gone) setError((e as Error).message) }), 150)
    return () => { gone = true; clearTimeout(t) }
    // `key` holds everything load() depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, page, per])
  const total = data?.page.total ?? 0
  return { rows: data?.rows ?? null, total, error, pager: { from: page * per + 1, to: Math.min(total, (page + 1) * per), total, page, pages: data?.page.total_pages ?? 1, setPage: (p: number) => setAt({ key, page: p }) } }
}

export function MarketplaceHub({ buyerName = "", shop = false }: { buyerName?: string; shop?: boolean }) {
  const [tab, setTab] = useState<Tab>("browse")
  const [search, setSearch] = useState("")
  const [hire, setHire] = useState(false)
  const [cart, setCart] = useState<CartLine[]>([])
  const [jobs, setJobs] = useState<JobCard[]>([])
  const [pay, setPay] = useState(false)
  const [ask, setAsk] = useState<Listing | null>(null)
  const [msg, setMsg] = useState("")
  const [stamp, setStamp] = useState(0)
  const done = useCallback((m: string) => { setMsg(m); setStamp(s => s + 1) }, [])

  useEffect(() => {
    fetch("/api/job-cards?limit=30").then(r => (r.ok ? r.json() : null)).then(d => {
      const list = d?.jobCards ?? d?.job_cards ?? d?.data ?? (Array.isArray(d) ? d : [])
      setJobs(list.filter((j: { status?: string }) => !["ready", "delivered", "cancelled"].includes(String(j.status))).slice(0, 30))
    }).catch(() => {})
  }, [])

  const add = (l: Listing) => {
    setCart(c => c.some(x => x.listing.id === l.id) ? c.map(x => x.listing.id === l.id ? { ...x, quantity: x.quantity + 1 } : x) : [...c, { listing: l, quantity: Math.max(1, l.min_order_qty || 1) }])
    setMsg(`${l.title} is in your cart`)
  }
  const count = cart.reduce((s, c) => s + c.quantity, 0)

  return (
    <>
      <Header title="Marketplace" actions={(
        <div style={{ display: "flex", gap: 8 }}>
          {shop && <Link href="/dashboard/store/products" className="g-btn g-btn-outline g-btn-sm">My products</Link>}
          <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={!count} onClick={() => setPay(true)}><ShoppingCart size={14} /> Cart ({count})</button>
        </div>
      )} />
      <main className="g-main isx-main">
        <section className="g-card isx mkh">
          <DeskTabs<Tab> label="Marketplace" value={tab} onChange={t => { setTab(t); setMsg("") }}
            tabs={[{ v: "browse", l: "Browse" }, { v: "buyer", l: "Buying" }, { v: "seller", l: "Selling" }, { v: "rfqs", l: "Quotes" }]}>
            {tab === "browse" && (
              <>
                <button type="button" className={`g-btn g-btn-sm ${hire ? "g-btn-primary" : "g-btn-outline"}`} aria-pressed={hire} onClick={() => setHire(h => !h)}>For hire</button>
                <input type="search" className="g-input mkh-search" placeholder="Search parts, sellers, brands" aria-label="Search the marketplace" value={search} onChange={e => setSearch(e.target.value)} />
              </>
            )}
          </DeskTabs>
          {msg && <div className="isx-note mkh-note" role="status"><span>{msg}</span><button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => setMsg("")}>Dismiss</button></div>}
          {tab === "browse" ? <Browse key="browse" search={search} hire={hire} add={add} ask={setAsk} done={done} />
            : tab === "rfqs" ? <Quotes key={`q${stamp}`} done={done} />
              : <Orders key={tab} side={tab} stamp={stamp} jobs={jobs} done={done} />}
        </section>
      </main>
      {pay && <Checkout cart={cart} setCart={setCart} jobs={jobs} name={buyerName} onClose={() => setPay(false)} onPlaced={m => { setPay(false); setCart([]); setTab("buyer"); done(m) }} />}
      {ask && <AskPrice listing={ask} name={buyerName} onClose={() => setAsk(null)} onDone={m => { setAsk(null); setTab("rfqs"); done(m) }} />}
    </>
  )
}

const STOCK: Record<string, string> = { in_stock: "In stock", low_stock: "Few left", out_of_stock: "Out of stock", on_order: "On order" }

function Browse({ search, hire, add, ask, done }: { search: string; hire: boolean; add: (l: Listing) => void; ask: (l: Listing) => void; done: (m: string) => void }) {
  const { ref, w, h } = useSize()
  const cols = Math.max(1, Math.floor((w + GAP) / (CARD_W + GAP)))
  const per = h ? Math.min(50, cols * Math.max(1, Math.floor((h + GAP) / (CARD_H + GAP)))) : 0
  const { rows, error, pager } = usePaged<Listing>(JSON.stringify([search.trim(), hire]), per, (page, page_size) => {
    const q = new URLSearchParams({ page: String(page), page_size: String(page_size), ...(search.trim() ? { search: search.trim() } : {}), ...(hire ? { allow_rental: "true" } : {}) })
    return send<{ listings: Listing[]; pagination: Page }>("GET", `/api/marketplace/listings?${q}`).then(r => ({ rows: r.listings, page: r.pagination }))
  })
  const trade = (l: Listing) => send("POST", `/api/marketplace/sellers/${l.seller_tenant_id}/trade-request`, { note: "Please show us trade prices" })
    .then(() => done(`${l.seller_name} has been asked for trade prices`), e => done((e as Error).message))
  return (
    <>
      <div ref={ref} className="mkt-grid" role="tabpanel" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {error ? <div role="alert" className="afm-err">{error}</div>
          : rows?.length === 0 ? <div style={{ gridColumn: "1 / -1", height: h }}><DeskEmpty art="marketplace" title="Nothing matches" text="Try another word or clear the search." /></div>
            : rows?.map(l => (
              <article key={l.id} className="mkt-card mkh-card">
                <div className="mkt-card-top">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {l.thumbnail ? <img className="mkh-thumb" src={l.thumbnail} alt="" width={44} height={44} loading="lazy" /> : <span className="isx-avatar mkh-thumb" aria-hidden="true"><Package size={18} /></span>}
                  <Two a={l.title} b={l.seller_name} />
                </div>
                <div className="mkt-price"><strong>{money(l.price, l.currency)}</strong><small>{l.unit}{l.price_tier === "trade" ? " · trade price" : ""}</small></div>
                <div className="mkh-meta">{[STOCK[l.availability_status] ?? l.availability_status.replace(/_/g, " "), l.brand, l.sku, l.allow_rental ? "for hire" : null].filter(Boolean).join(" · ")}</div>
                <div className="mkh-acts">
                  {l.is_own_listing ? <span className="mkh-pill">Your listing</span> : (
                    <>
                      <button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={l.availability_status === "out_of_stock"} onClick={() => add(l)}>Add</button>
                      <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => ask(l)}>Ask price</button>
                      {l.price_tier !== "trade" && <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={() => void trade(l)}>Trade</button>}
                    </>
                  )}
                </div>
              </article>
            ))}
      </div>
      <DeskPager {...pager} />
    </>
  )
}

function Orders({ side, stamp, jobs, done }: { side: Side; stamp: number; jobs: JobCard[]; done: (m: string) => void }) {
  const { ref, h } = useSize()
  const per = h ? Math.max(1, Math.floor((h - HEAD_H) / ROW_H)) : 0
  const { rows, error, pager } = usePaged<Order>(`${side}${stamp}`, per, (page, page_size) =>
    send<{ orders: Order[]; pagination: Page }>("GET", `/api/marketplace/orders?side=${side}&page=${page}&page_size=${Math.min(100, page_size)}`).then(r => ({ rows: r.orders, page: r.pagination })))
  const [open, setOpen] = useState<{ id: string; step?: Parameters<typeof OrderPopup>[0]["start"] } | null>(null)
  return (
    <>
      <div ref={ref} className="isx-body" role="tabpanel">
        {error ? <div role="alert" className="afm-err">{error}</div>
          : rows?.length === 0 ? <DeskEmpty art="marketplace" title={side === "buyer" ? "You have not bought anything yet" : "No orders yet"} text={side === "buyer" ? "Add parts to the cart from Browse." : "Orders from other workspaces land here."} />
            : rows && (
              <table className="isx-table mkh-table mkh-orders">
                <thead><tr><th>{side === "buyer" ? "Seller" : "Buyer"}</th><th>Order</th><th className="mkh-wide">{side === "buyer" ? "Supplier bill" : "Invoice"}</th><th>Where it is</th><th className="num">Total</th><th className="isx-col-act" /></tr></thead>
                <tbody>{rows.map(o => {
                  const stage = orderStage(o), next = orderSteps(o, side)[0]
                  const act = next && next.step !== "cancel" && next.step !== "return" && !(next.step === "pay" && o.payment_reference && o.payment_status !== "rejected") ? next : null
                  return (
                    <tr key={o.id}>
                      <td><button type="button" className="mkh-link" onClick={() => setOpen({ id: o.id })}><Two a={side === "buyer" ? o.seller_tenant_name : o.buyer_tenant_name} b={o.items.map(i => `${num(i.quantity)} × ${i.title}`).join(", ")} /></button></td>
                      <td><Two a={o.order_number} b={day(o.created_at)} /></td>
                      <td className="mkh-wide"><Two a={(side === "buyer" ? o.buyer_bill_number : o.seller_invoice_number) ?? (["received", "returned", "cancelled"].includes(o.status) ? "None" : "Not yet")} b={[o.refused_credit_note_number, o.return_credit_note_number].filter(Boolean).join(", ") || paymentState(o, side)} /></td>
                      <td><span className={`mkh-pill${stage.hot ? " is-brand" : ""}`}>{stage.label}</span></td>
                      <td className="num">{money(o.total_amount, o.currency)}</td>
                      <td className="isx-col-act">{act ? <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setOpen({ id: o.id, step: act.step })}>{act.step === "pay" ? "Send reference" : act.step === "refused" ? "Credit refused" : act.label}</button>
                        : <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setOpen({ id: o.id })}>Open</button>}</td>
                    </tr>
                  )
                })}</tbody>
              </table>
            )}
      </div>
      <DeskPager {...pager} />
      {open && <OrderPopup id={open.id} side={side} start={open.step} jobs={jobs} onClose={() => setOpen(null)} onDone={m => { setOpen(null); done(m) }} />}
    </>
  )
}

type QuoteRow = Rfq & { side: Side }
function Quotes({ done }: { done: (m: string) => void }) {
  const { ref, h } = useSize()
  const per = h ? Math.max(1, Math.floor((h - HEAD_H) / ROW_H)) : 0
  const [rows, setRows] = useState<QuoteRow[] | null>(null)
  const [page, setPage] = useState(0)
  const [open, setOpen] = useState<QuoteRow | null>(null)
  useEffect(() => {
    // Asked and received together, newest first.
    Promise.all((["buyer", "seller"] as const).map(side => send<{ rfqs: Rfq[] }>("GET", `/api/marketplace/rfqs?side=${side}&page_size=100`).then(r => r.rfqs.map(q => ({ ...q, side })))))
      .then(([a, b]) => setRows([...a, ...b].sort((x, y) => y.created_at.localeCompare(x.created_at))), () => setRows([]))
  }, [])
  const total = rows?.length ?? 0, pages = Math.max(1, Math.ceil(total / Math.max(1, per)))
  return (
    <>
      <div ref={ref} className="isx-body" role="tabpanel">
        {rows?.length === 0 ? <DeskEmpty art="marketplace" title="No quotes yet" text="Use Ask price on anything in Browse." /> : rows && per > 0 && (
          <table className="isx-table mkh-table">
            <thead><tr><th>Items</th><th>With</th><th>Where it is</th><th className="num">Price</th><th className="isx-col-act" /></tr></thead>
            <tbody>{rows.slice(page * per, page * per + per).map(r => {
              const mine = r.side === "seller" ? ["requested", "countered"].includes(r.status) : r.status === "quoted"
              return (
                <tr key={`${r.id}${r.side}`}>
                  <td><Two a={r.items.map(i => `${num(i.quantity)} × ${i.title}`).join(", ")} b={r.rfq_number} /></td>
                  <td><Two a={r.side === "buyer" ? r.seller_tenant_name : r.buyer_tenant_name} b={r.side === "buyer" ? "You asked" : "Asked you"} /></td>
                  <td><span className={`mkh-pill${mine ? " is-brand" : ""}`}>{rfqState[r.status] ?? r.status}</span></td>
                  <td className="num">{num(r.quoted_total) ? money(r.quoted_total, r.currency) : "Not yet"}</td>
                  <td className="isx-col-act"><button type="button" className={`g-btn g-btn-sm ${mine ? "g-btn-primary" : "g-btn-outline"}`} onClick={() => setOpen(r)}>{mine ? (r.side === "seller" ? "Give a price" : "Answer") : "Open"}</button></td>
                </tr>
              )
            })}</tbody>
          </table>
        )}
      </div>
      <DeskPager from={page * per + 1} to={Math.min(total, (page + 1) * per)} total={total} page={page} pages={pages} setPage={setPage} />
      {open && <QuotePopup q={open} onClose={() => setOpen(null)} onDone={done} />}
    </>
  )
}

function QuotePopup({ q, onClose, onDone }: { q: QuoteRow; onClose: () => void; onDone: (m: string) => void }) {
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const at = `/api/marketplace/rfqs/${q.id}`
  const m = (n: unknown) => money(n, q.currency)
  const pricing = q.side === "seller" && ["requested", "countered", "quoted", "expired"].includes(q.status)
  const answering = q.side === "buyer" && q.status === "quoted"
  async function go(work: () => Promise<string>) {
    setBusy(true); setError("")
    try { onDone(await work()) } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const submit = (f: FormData) => go(async () => {
    const s = (k: string) => String(f.get(k) ?? "").trim() || undefined
    if (pricing) {
      await send("POST", `${at}/quote`, { prices: q.items.map((i, n) => ({ listing_id: i.listing_id, unit_price: num(s(`p${n}`)) })), delivery_fee: num(s("fee")), valid_days: num(s("days")) || 7, notes: s("notes") })
      return `${q.rfq_number}: price sent`
    }
    const r = await send<{ order: { order_number: string } }>("POST", `${at}/accept`, { revision: q.revision, payment_method: s("method"), payment_reference: s("reference") })
    return `${r.order.order_number} placed at the agreed price`
  })
  const answer = (action: "counter" | "reject", notes?: string) => go(async () => { await send("POST", `${at}/answer`, { action, notes }); return `${q.rfq_number}: ${action === "reject" ? "declined" : "lower price asked"}` })
  return (
    <Popup title={q.rfq_number} onClose={onClose}>
      <form className="afm-step" onSubmit={e => { e.preventDefault(); void submit(new FormData(e.currentTarget)) }}>
        <div className="mkh-lines">
          {q.items.map((i, n) => (
            <div key={i.listing_id}><Two a={i.title} b={`${num(i.quantity)} wanted · list price ${m(i.list_price)}`} />
              {pricing ? <input className="g-input mkh-price" name={`p${n}`} type="number" min={0.01} step="any" required aria-label={`Your price for one ${i.title}`} placeholder="Price each" defaultValue={i.unit_price ?? ""} /> : <b>{i.unit_price == null ? "Not priced" : m(i.unit_price)}</b>}</div>
          ))}
          {!pricing && num(q.quoted_total) > 0 && <div className="is-total"><span>Total{num(q.delivery_fee) ? `, with ${m(q.delivery_fee)} delivery` : ""}</span><b>{m(q.quoted_total)}</b></div>}
        </div>
        {q.buyer_notes && <p className="afm-hint">{q.buyer_tenant_name}: {q.buyer_notes}</p>}
        {q.seller_notes && <p className="afm-hint">{q.seller_tenant_name}: {q.seller_notes}</p>}
        {pricing && <div className="afm-grid"><Field label="Delivery" name="fee" type="number" min={0} step="any" defaultValue={num(q.delivery_fee) || ""} /><Field label="Good for (days)" name="days" type="number" min={1} max={90} defaultValue={7} /><Field label="Note" name="notes" maxLength={1000} /></div>}
        {answering && (
          <div className="afm-grid">
            <Select label="Pay with" name="method" options={[["bank", "Bank transfer"], ["mpesa", "M-Pesa"], ["tigopesa", "Tigo Pesa"], ["airtel", "Airtel Money"], ["halotel", "Halotel"]]} />
            <Field label="Payment reference (can come later)" name="reference" maxLength={120} />
            <Field label="Or ask for a lower price" id="mkh-counter" maxLength={1000} placeholder="What price works for you?" />
          </div>
        )}
        {q.expires_at && (answering || pricing) && <p className="afm-hint">Open until {day(q.expires_at)}</p>}
        {error && <div role="alert" className="afm-err">{error}</div>}
        {(pricing || answering) && (
          <div className="mkh-foot-acts">
            {q.status !== "expired" && <button type="button" className="g-btn g-btn-ghost g-btn-sm" disabled={busy} onClick={() => void answer("reject")}>Decline</button>}
            {answering && <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={busy} onClick={() => {
              const notes = (document.getElementById("mkh-counter") as HTMLInputElement | null)?.value.trim()
              if (notes) void answer("counter", notes); else setError("Say what price works for you") }}>Ask lower</button>}
            <button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy}>{busy ? "Saving…" : pricing ? "Send price" : "Accept and order"}</button>
          </div>
        )}
      </form>
    </Popup>
  )
}

function AskPrice({ listing: l, name, onClose, onDone }: { listing: Listing; name: string; onClose: () => void; onDone: (m: string) => void }) {
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  async function submit(f: FormData) {
    setBusy(true); setError("")
    const s = (k: string) => String(f.get(k) ?? "").trim()
    try {
      await send("POST", "/api/marketplace/rfqs", { items: [{ listing_id: l.id, quantity: num(s("quantity")) }], recipient_name: s("name"), recipient_phone: s("phone"), notes: s("notes") || undefined })
      onDone(`${l.seller_name} has been asked for a price`)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Popup title="Ask for a price" onClose={onClose}>
      <form className="afm-step" onSubmit={e => { e.preventDefault(); void submit(new FormData(e.currentTarget)) }}>
        <Two a={l.title} b={`${l.seller_name} · ${money(l.price, l.currency)} now`} />
        <div className="afm-grid">
          <Field label="How many" name="quantity" type="number" min={1} required defaultValue={Math.max(2, l.min_order_qty || 1)} />
          <Field label="Your name" name="name" required maxLength={200} defaultValue={name} />
          <Field label="Phone" name="phone" type="tel" required minLength={6} maxLength={40} placeholder="+255 7…" />
        </div>
        <Text label="Note to the seller" name="notes" rows={2} maxLength={1000} placeholder="When you need it, or the price you hope for" />
        {error && <div role="alert" className="afm-err">{error}</div>}
        <div className="mkh-foot-acts"><button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={onClose}>Cancel</button><button type="submit" className="g-btn g-btn-primary g-btn-sm" disabled={busy}>{busy ? "Sending…" : "Ask"}</button></div>
      </form>
    </Popup>
  )
}
