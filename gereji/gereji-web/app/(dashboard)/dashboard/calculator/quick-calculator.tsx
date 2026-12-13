"use client"

/**
 * Quote calculator: price a job from the workspace's own services, spare parts (catalogue, with
 * stock) and tool / equipment hire (hire rate cards), add a discount and VAT, then show how the
 * customer could pay it over time — deposit, rate and term give the monthly instalment, interest
 * and a full schedule (lib/repayment.ts). Indicative only: a lender sets the real terms.
 * Nothing is saved until it becomes an estimate or a finance application.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { CalendarRange, ChevronLeft, ChevronRight, FileText, Landmark, Printer, RotateCcw, X } from "lucide-react"
import { LineEditor, newLine, type DraftLine } from "../estimates/_line-editor"
import { useCurrency } from "@/lib/currency-context"
import { formatCurrency } from "@/lib/utils"
import { repaymentPlan, type RepaymentMethod } from "@/lib/repayment"
import "./calculator.css"
import { NumberInput } from "@/components/ui/number-input"

const NO_DECIMALS = ["TZS", "UGX", "RWF", "BIF", "KES", "MWK"]
const TERMS = [3, 6, 12, 24]
const LINE_H = 64 // fallback until a real row is measured

/**
 * How many line rows fit the lines pane: its height, less the editor's picker bar and table head
 * (both measured), divided by a real row's height. Keeps the card free of scrolling.
 */
function useLineRows(deps: unknown) {
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  const ref = useCallback((n: HTMLDivElement | null) => setEl(n), [])
  const [rows, setRows] = useState(4)
  const measure = useCallback(() => {
    if (!el) return
    const table = el.querySelector("table")
    const head = table?.querySelector("thead")
    const row = table?.querySelector("tbody tr") as HTMLElement | null
    const top = table ? table.getBoundingClientRect().top - el.getBoundingClientRect().top : 64
    const rowH = Math.max(48, row?.getBoundingClientRect().height ?? LINE_H)
    const free = el.clientHeight - top - (head?.getBoundingClientRect().height ?? 40) - 4
    setRows(Math.max(1, Math.floor(free / rowH)))
  }, [el])
  useEffect(() => {
    if (!el) return
    const ro = new ResizeObserver(() => measure())
    ro.observe(el)
    return () => ro.disconnect()
  }, [el, measure])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { measure() }, [measure, deps])
  return { ref, rows }
}

export function QuickCalculator({ taxPct, taxCode, workshop }: { taxPct: number | null; taxCode: string | null; workshop: string }) {
  const router = useRouter()
  const { currency } = useCurrency()
  const decimals = NO_DECIMALS.includes(currency) ? 0 : 2
  const money = (n: number) => formatCurrency(n, currency)

  const [lines, setLines] = useState<DraftLine[]>([newLine("part"), newLine("labour")])
  const [discount, setDiscount] = useState("")
  const [discountIsPct, setDiscountIsPct] = useState(true)
  const [plan, setPlan] = useState(false)
  const [deposit, setDeposit] = useState("30")
  const [depositIsPct, setDepositIsPct] = useState(true)
  const [rate, setRate] = useState("18")
  const [months, setMonths] = useState(6)
  const [method, setMethod] = useState<RepaymentMethod>("reducing")
  const [fee, setFee] = useState("")
  const [schedule, setSchedule] = useState(false)
  const [error, setError] = useState("")
  const [side, setSide] = useState<"quote" | "plan">("quote")
  const [page, setPage] = useState(0)

  // ── Quote totals ──
  const filled = lines.filter(l => l.description.trim())
  const unpriced = filled.filter(l => l.unit_price === "").length
  const subtotal = lines.reduce((s, l) => s + (Number(l.unit_price) || 0) * (Number(l.quantity) || 0), 0)
  const dNum = Math.max(0, Number(discount) || 0)
  const discountAmt = Math.min(subtotal, discountIsPct ? subtotal * Math.min(dNum, 100) / 100 : dNum)
  const net = subtotal - discountAmt
  const vat = taxPct ? net * taxPct / 100 : 0
  const total = net + vat
  const counts = {
    services: filled.filter(l => !l.product_id && !l.description.startsWith("Hire: ") && l.catalogue_price != null).length,
    parts: filled.filter(l => l.product_id).length,
    tools: filled.filter(l => l.description.startsWith("Hire: ")).length,
  }

  // ── Lines, paged to fit ──
  const fit = useLineRows(lines.length)
  const per = fit.rows
  const pages = Math.max(1, Math.ceil(lines.length / per))
  const pg = Math.min(page, pages - 1)
  const from = pg * per
  const pageLines = lines.slice(from, from + per)
  /** The editor edits one page; splice its result back. A line it adds lands at the end of this page, so follow it. */
  function onPageChange(next: DraftLine[]) {
    const merged = [...lines.slice(0, from), ...next, ...lines.slice(from + per)]
    setLines(merged)
    if (next.length > pageLines.length) {
      const added = next[next.length - 1]
      const at = merged.findIndex(l => l.key === added.key)
      if (at >= 0) setPage(Math.floor(at / per))
    }
  }

  // ── Pay over time ──
  const depNum = Math.max(0, Number(deposit) || 0)
  const depositAmt = Math.min(total, depositIsPct ? total * Math.min(depNum, 100) / 100 : depNum)
  const rp = useMemo(() => repaymentPlan({
    price: total, deposit: depositAmt, ratePa: Math.max(0, Number(rate) || 0), months, method, feePct: Math.max(0, Number(fee) || 0), decimals,
  }), [total, depositAmt, rate, months, method, fee, decimals])

  function toEstimate() {
    setError("")
    if (filled.length === 0) return setError("Add at least one line")
    try { sessionStorage.setItem("gereji-calc-lines", JSON.stringify(filled)) } catch { return setError("Your browser blocked the hand-off; build the estimate directly instead") }
    router.push("/dashboard/estimates/new?from=calculator")
  }

  function reset() {
    setLines([newLine("part"), newLine("labour")]); setDiscount(""); setPlan(false); setError(""); setPage(0); setSide("quote")
  }

  const financeHref = `/dashboard/store/finance/market/new?${new URLSearchParams({
    cash_price: String(Math.round(total)), deposit: String(Math.round(depositAmt)), term: String(months), currency,
  }).toString()}`

  return (
    <section className="g-card qc qc-print-root" aria-label="Quote calculator">
      <div className="qc-print-head" aria-hidden="true">
        <strong>{workshop}</strong> · Quote · {new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })}
      </div>

      <div className="qc-lines">
        <div className="qc-pane-head">
          <div>
            <h2>Services, spare parts and tools</h2>
            <p>{counts.services} service{counts.services === 1 ? "" : "s"} · {counts.parts} spare part{counts.parts === 1 ? "" : "s"} · {counts.tools} tool hire · nothing is saved until you make it an estimate</p>
          </div>
        </div>
        <div ref={fit.ref} className="qc-editor">
          <LineEditor lines={pageLines} onChange={onPageChange} taxPct={taxPct ?? 0} allowTools showTotals={false} />
        </div>
        <footer className="qc-foot">
          <span>
            {lines.length === 0 ? "No lines" : `Lines ${from + 1}–${Math.min(lines.length, from + per)} of ${lines.length}`}
            {unpriced > 0 && <span className="qc-warn"> · {unpriced} without a price, left out of the total</span>}
          </span>
          {pages > 1 && (
            <div className="qc-pager">
              <button type="button" onClick={() => setPage(pg - 1)} disabled={pg === 0} aria-label="Previous lines"><ChevronLeft size={16} /></button>
              <span>{pg + 1} / {pages}</span>
              <button type="button" onClick={() => setPage(pg + 1)} disabled={pg >= pages - 1} aria-label="Next lines"><ChevronRight size={16} /></button>
            </div>
          )}
        </footer>

        {/* Print shows every line, not just the page on screen. */}
        <table className="qc-print-lines">
          <thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Amount</th></tr></thead>
          <tbody>
            {filled.map(l => (
              <tr key={l.key}><td>{l.description}</td><td>{l.quantity}</td><td>{l.unit_price === "" ? "—" : money(Number(l.unit_price))}</td><td>{l.unit_price === "" ? "—" : money((Number(l.unit_price) || 0) * (Number(l.quantity) || 0))}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <aside className="qc-side">
        <div className="qc-tabs" role="tablist" aria-label="Quote and payment">
          <button type="button" role="tab" aria-selected={side === "quote"} className={side === "quote" ? "is-on" : ""} onClick={() => setSide("quote")}><FileText size={14} /> Quote</button>
          <button type="button" role="tab" aria-selected={side === "plan"} className={side === "plan" ? "is-on" : ""} onClick={() => { setSide("plan"); setPlan(true) }}><Landmark size={14} /> Pay over time</button>
        </div>

        <div className={`qc-side-body qc-totals${side === "quote" ? "" : " qc-print-only"}`} role="tabpanel" aria-label="Quote">
          <dl className="qc-dl">
            <div><dt>Subtotal</dt><dd>{money(subtotal)}</dd></div>
            <div className="qc-disc">
              <dt><label htmlFor="qc-disc">Discount</label></dt>
              <dd>
                <span className="qc-inline">
                  <NumberInput id="qc-disc" className="g-input" min={0} value={discount} onChange={e => setDiscount(e.target.value)} placeholder="0" />
                  <span className="qc-seg" role="radiogroup" aria-label="Discount as">
                    <button type="button" role="radio" aria-checked={discountIsPct} className={discountIsPct ? "is-on" : ""} onClick={() => setDiscountIsPct(true)}>%</button>
                    <button type="button" role="radio" aria-checked={!discountIsPct} className={!discountIsPct ? "is-on" : ""} onClick={() => setDiscountIsPct(false)}>{currency}</button>
                  </span>
                </span>
                {discountAmt > 0 && <small>−{money(discountAmt)}</small>}
              </dd>
            </div>
            <div><dt>VAT {taxPct != null ? `${taxPct}%${taxCode ? ` (${taxCode})` : ""}` : ""}</dt><dd>{taxPct != null ? money(vat) : <small>No default sales tax in FinOps</small>}</dd></div>
            <div className="qc-total"><dt>Total</dt><dd>{money(total)}</dd></div>
          </dl>
          {plan && rp.principal > 0 && (
            <button type="button" className="qc-teaser" onClick={() => setSide("plan")}>
              <span>Or pay over {months} months</span><strong>{money(rp.instalment)}<small> a month</small></strong>
            </button>
          )}
          {error && <p role="alert" className="qc-err">{error}</p>}
          {discountAmt > 0 && <p className="qc-note">The estimate starts at the line prices; apply the discount there.</p>}
          <div className="qc-acts">
            <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={toEstimate}><FileText size={14} /> Turn into an estimate</button>
            <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => window.print()} disabled={total <= 0}><Printer size={14} /> Print</button>
            <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={reset}><RotateCcw size={14} /> Start again</button>
          </div>
        </div>

        <div className={`qc-side-body qc-plan${side === "plan" ? "" : " qc-print-only"}${plan ? "" : " is-off"}`} role="tabpanel" aria-label="Pay over time">
          <div className="qc-plan-head">
            <span>Show a deposit and monthly payments instead of {money(total)} today.</span>
            <label className="qc-switch">
              <input type="checkbox" checked={plan} onChange={e => setPlan(e.target.checked)} />
              <span>{plan ? "On" : "Off"}</span>
            </label>
          </div>
          {plan && (
            <>
              <div className="qc-grid">
                <div className="g-form-group"><span className="g-label">Deposit</span>
                  <span className="qc-inline">
                    <NumberInput className="g-input" min={0} value={deposit} onChange={e => setDeposit(e.target.value)} aria-label="Deposit" />
                    <span className="qc-seg" role="radiogroup" aria-label="Deposit as">
                      <button type="button" role="radio" aria-checked={depositIsPct} className={depositIsPct ? "is-on" : ""} onClick={() => setDepositIsPct(true)}>%</button>
                      <button type="button" role="radio" aria-checked={!depositIsPct} className={!depositIsPct ? "is-on" : ""} onClick={() => setDepositIsPct(false)}>{currency}</button>
                    </span>
                  </span>
                </div>
                <div className="g-form-group"><label className="g-label" htmlFor="qc-rate">Interest (% a year)</label>
                  <NumberInput id="qc-rate" className="g-input" min={0} value={rate} onChange={e => setRate(e.target.value)} />
                </div>
                <div className="g-form-group qc-full"><span className="g-label">Months</span>
                  <span className="qc-terms" role="radiogroup" aria-label="Months">
                    {TERMS.map(t => <button key={t} type="button" role="radio" aria-checked={months === t} className={months === t ? "is-on" : ""} onClick={() => setMonths(t)}>{t}</button>)}
                    <NumberInput className="g-input" min={1} max={120} step={1} value={months} onChange={e => setMonths(Math.max(1, Math.min(120, Number(e.target.value) || 1)))} aria-label="Other number of months" />
                  </span>
                </div>
                <div className="g-form-group"><span className="g-label">Interest method</span>
                  <span className="qc-seg is-wide" role="radiogroup" aria-label="Interest method">
                    <button type="button" role="radio" aria-checked={method === "reducing"} className={method === "reducing" ? "is-on" : ""} onClick={() => setMethod("reducing")}>Reducing</button>
                    <button type="button" role="radio" aria-checked={method === "flat"} className={method === "flat" ? "is-on" : ""} onClick={() => setMethod("flat")}>Flat</button>
                  </span>
                </div>
                <div className="g-form-group"><label className="g-label" htmlFor="qc-fee">Arrangement fee (%)</label>
                  <NumberInput id="qc-fee" className="g-input" min={0} value={fee} onChange={e => setFee(e.target.value)} placeholder="0" />
                </div>
              </div>

              <div className="qc-result">
                <div className="qc-big"><span>Monthly</span><strong>{money(rp.instalment)}</strong><small>× {months} month{months === 1 ? "" : "s"}</small></div>
                <dl className="qc-dl is-compact">
                  <div><dt>Pay today</dt><dd>{money(rp.upfront)}<small>{rp.fee > 0 ? ` incl. fee ${money(rp.fee)}` : ""}</small></dd></div>
                  <div><dt>Financed</dt><dd>{money(rp.principal)}</dd></div>
                  <div><dt>Interest</dt><dd>{money(rp.totalInterest)}</dd></div>
                  <div className="qc-total"><dt>Total paid</dt><dd>{money(rp.totalPayable)}</dd></div>
                </dl>
                {method === "flat" && rp.principal > 0 && Number(rate) > 0 && (
                  <p className="qc-note">A flat {Number(rate)}% costs about the same as {rp.effectiveRatePa}% on a reducing balance.</p>
                )}
              </div>
              <div className="qc-acts">
                <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setSchedule(true)} disabled={rp.principal <= 0}><CalendarRange size={14} /> Schedule</button>
                <Link href={financeHref} className="g-btn g-btn-outline g-btn-sm"><Landmark size={14} /> Apply to a lender</Link>
              </div>
              <p className="qc-note">An example to talk through with the customer, not an offer. The lender sets the real rate, fees and term.</p>
            </>
          )}
        </div>
      </aside>

      {schedule && <ScheduleModal plan={rp} money={money} onClose={() => setSchedule(false)} />}
    </section>
  )
}

function ScheduleModal({ plan, money, onClose }: { plan: ReturnType<typeof repaymentPlan>; money: (n: number) => string; onClose: () => void }) {
  const ref = useRef(onClose)
  useEffect(() => { ref.current = onClose }, [onClose])
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") ref.current() }
    window.addEventListener("keydown", k)
    return () => window.removeEventListener("keydown", k)
  }, [])
  const start = new Date()
  const PER = 12
  const [pg, setPg] = useState(0)
  const pages = Math.max(1, Math.ceil(plan.schedule.length / PER))
  return (
    <div className="g-modal-backdrop" style={{ zIndex: 1000 }} onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
      <div className="g-modal qc-modal" role="dialog" aria-modal="true" aria-label="Payment schedule">
        <div className="g-modal-header" style={{ padding: "14px 18px" }}>
          <div className="g-modal-title"><CalendarRange size={17} style={{ verticalAlign: -3, marginRight: 6 }} />Payment schedule</div>
          <button type="button" className="g-btn g-btn-ghost g-btn-sm" onClick={onClose} aria-label="Close"><X size={15} /></button>
        </div>
        <div className="g-modal-body qc-sched-body">
          <p className="g-td-sm" style={{ marginTop: 0 }}>Pay today {money(plan.upfront)}, then {plan.schedule.length} monthly payments. Dates assume the first payment a month from today.</p>
          <table className="g-table qc-sched">
            <thead><tr><th>#</th><th>Due</th><th className="num">Payment</th><th className="num">Principal</th><th className="num">Interest</th><th className="num">Still owed</th></tr></thead>
            <tbody>
              {plan.schedule.map(r => {
                const shown = r.month > pg * PER && r.month <= (pg + 1) * PER
                const due = new Date(start.getFullYear(), start.getMonth() + r.month, start.getDate())
                return (
                  <tr key={r.month} className={shown ? undefined : "qc-print-only"}>
                    <td>{r.month}</td><td>{due.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</td>
                    <td className="num"><strong>{money(r.payment)}</strong></td><td className="num">{money(r.principal)}</td><td className="num">{money(r.interest)}</td><td className="num">{money(r.balance)}</td>
                  </tr>
                )
              })}
            </tbody>
            <tfoot><tr><td colSpan={2}>Total</td><td className="num"><strong>{money(plan.schedule.reduce((s, r) => s + r.payment, 0))}</strong></td><td className="num">{money(plan.principal)}</td><td className="num">{money(plan.totalInterest)}</td><td /></tr></tfoot>
          </table>
        </div>
        <div className="g-modal-footer" style={{ padding: "12px 18px" }}>
          {pages > 1 && (
            <div className="qc-pager" style={{ marginRight: "auto" }}>
              <button type="button" onClick={() => setPg(pg - 1)} disabled={pg === 0} aria-label="Earlier payments"><ChevronLeft size={16} /></button>
              <span>Months {pg * PER + 1}–{Math.min(plan.schedule.length, (pg + 1) * PER)} of {plan.schedule.length}</span>
              <button type="button" onClick={() => setPg(pg + 1)} disabled={pg >= pages - 1} aria-label="Later payments"><ChevronRight size={16} /></button>
            </div>
          )}
          <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => window.print()}><Printer size={14} /> Print</button>
          <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  )
}
