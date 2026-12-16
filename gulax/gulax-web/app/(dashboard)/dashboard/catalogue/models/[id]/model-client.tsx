"use client"

/** One catalogue model as a single card: head · figures · Parts that fit / Doesn't fit / Photos / Details tabs. */

import { useCallback, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, Boxes, Check, ImageOff, ImagePlus, Pencil, Plus, Trash2, Workflow, X } from "lucide-react"
import { Header } from "@/components/layout/header"
import { formatCurrency } from "@/lib/utils"
import type { CatalogModel, FitmentRow, MediaItem } from "@/lib/data/catalog"
import { CLASS_ICON, cap, tierOf } from "../../_shared"
import { Pager, pageOf, useBox } from "../../_ui"
import { ConfirmDialog, DeleteDialog, ModelDialog, send } from "../../catalogue-dialogs"
import { FitmentDialog } from "./fitment-dialog"
import "../../catalogue.css"
import "../../parts/[id]/part.css"
import "../../sub-pages.css"

type Tab = "fits" | "nofit" | "photos" | "details"
type Popup = { kind: "edit" } | { kind: "delete" } | { kind: "fit"; row: FitmentRow | null } | { kind: "unfit"; row: FitmentRow } | { kind: "photo"; row: MediaItem } | null

const ROW_H = 62
const HEAD_H = 52
const TILE_W = 220
const TILE_H = 214

const appliesTo = (p: FitmentRow) =>
  [p.year_from ? `${p.year_from}–${p.year_to ?? "now"}` : p.year_to && `Up to ${p.year_to}`, p.engine_code, p.serial_from && `S/N ${p.serial_from}–${p.serial_to ?? ""}`].filter(Boolean).join(" · ") || "All of this model"

export default function ModelClient({ m, images, compatible, incompatible, canManage }: {
  m: CatalogModel; images: MediaItem[]; compatible: FitmentRow[]; incompatible: FitmentRow[]; canManage: boolean
}) {
  const router = useRouter()
  const box = useBox()
  const [tab, setTab] = useState<Tab>("fits")
  const [page, setPage] = useState(0)
  const [popup, setPopup] = useState<Popup>(null)
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null)
  const [finding, setFinding] = useState(false)

  const name = `${m.make} ${m.model}`
  const years = m.prod_year_from ? `${m.prod_year_from}–${m.prod_year_to ?? "now"}` : null
  const Icon = CLASS_ICON[m.asset_class] ?? Boxes
  const close = useCallback(() => setPopup(null), [])
  const done = (text: string) => { setPopup(null); setToast({ text }); router.refresh() }
  const pick = (t: Tab) => { setTab(t); setPage(0) }

  const rows = tab === "nofit" ? incompatible : compatible
  const list = pageOf(rows, Math.floor((box.h - HEAD_H) / ROW_H), page)
  const cols = Math.max(1, Math.floor((box.w + 12) / (TILE_W + 12)))
  const photos = pageOf(images, cols * Math.max(1, Math.floor((box.h + 12) / (TILE_H + 12))), page)

  // Asks Wikimedia Commons for up to three freely licensed photos of this model.
  const findPhotos = async () => {
    setFinding(true); setToast(null)
    const r = await fetch(`/api/catalog/models/${m.id}/images/commons`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }).catch(() => null)
    const d = await r?.json().catch(() => null)
    setFinding(false)
    if (!r?.ok) return setToast({ text: d?.error ?? "Couldn't fetch photos. Try again.", err: true })
    setToast({ text: d.added.length ? `${d.added.length} licensed photo${d.added.length > 1 ? "s" : ""} added.` : "No freely licensed photo found for this model." })
    router.refresh()
  }

  const TABS: { v: Tab; l: string; n?: number }[] = [
    { v: "fits", l: "Parts that fit", n: compatible.length }, { v: "nofit", l: "Doesn't fit", n: incompatible.length },
    { v: "photos", l: "Photos", n: images.length }, { v: "details", l: "Details" },
  ]
  const FACTS: [string, string | null | undefined][] = [
    ["Class", cap(m.asset_class)], ["Generation", m.generation], ["Years made", years], ["Engine", m.engine_code], ["Transmission", m.transmission], ["Drivetrain", m.drivetrain],
    ["Body", m.body_type], ["Trim", m.trim], ["Market", m.market], ["VIN rule", m.vin_rule], ["Source", m.source_name], ["Licence", m.source_license], ["Revision", String(m.revision ?? 1)],
  ]

  return (
    <>
      <Header title={name} />
      <main className="g-main cpd-main">
        <section className="g-card cpd" aria-label={name}>
          <div className="cpd-head">
            <Link href="/dashboard/catalogue" className="cpd-back" aria-label="Back to the catalogue"><ArrowLeft size={17} /></Link>
            <span className="cpd-avatar csp-avatar" aria-hidden="true">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {images[0] ? <img src={images[0].url} alt="" /> : <Icon size={24} strokeWidth={1.7} />}
            </span>
            <div className="cpd-title">
              <div className="cpd-title-row"><h2>{name}</h2><span className="g-badge g-badge-gray csp-badge">{cap(m.asset_class)}</span></div>
              <div className="cpd-meta">{[m.generation, years, m.engine_code, m.market].filter(Boolean).map(x => <span key={x}>{x}</span>)}</div>
            </div>
            <div className="cpd-actions">
              <Link href={`/dashboard/diagrams?model=${m.id}`} className="g-btn g-btn-outline g-btn-sm" title="Diagrams"><Workflow size={14} /> <span className="csp-lbl">Diagrams</span></Link>
              {canManage && <button type="button" className="g-btn g-btn-outline g-btn-sm" onClick={() => setPopup({ kind: "edit" })} title="Edit"><Pencil size={14} /> <span className="csp-lbl">Edit</span></button>}
              {canManage && <button type="button" className="g-btn g-btn-ghost g-btn-sm csp-del" onClick={() => setPopup({ kind: "delete" })} aria-label={`Delete ${name}`} title="Delete"><Trash2 size={15} /></button>}
            </div>
          </div>

          <div className="csp-bar">
            <div className="cpd-tabs" role="tablist" aria-label="Model information">
              {TABS.map(t => (
                <button key={t.v} type="button" role="tab" aria-selected={tab === t.v} className={tab === t.v ? "is-on" : ""} onClick={() => pick(t.v)}>
                  {t.l}{t.n !== undefined && <span className="cpd-count">{t.n}</span>}
                </button>
              ))}
            </div>
            {canManage && (tab === "fits" || tab === "nofit") && <button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setPopup({ kind: "fit", row: null })}><Plus size={14} /> <span className="csp-lbl">Add part</span></button>}
            {canManage && tab === "photos" && images.length > 0 && <button type="button" className="g-btn g-btn-outline g-btn-sm" disabled={finding} onClick={findPhotos}><ImagePlus size={14} /> <span className="csp-lbl">{finding ? "Searching…" : "Find photos"}</span></button>}
          </div>

          <div ref={box.ref} className={`cpd-body${tab === "photos" ? " csp-pad" : ""}`} role="tabpanel">
            {(tab === "fits" || tab === "nofit") && (rows.length === 0 ? (
              <div className="ctl-empty">
                <span className="ctl-empty-ic" aria-hidden="true"><Boxes size={34} strokeWidth={1.6} /></span>
                <strong>{tab === "fits" ? "No parts linked yet" : "Nothing ruled out"}</strong>
                <span>{tab === "fits" ? `Link the parts you know fit the ${name}, so staff find them from here.` : "Record a part that looks right but doesn't fit, so nobody orders it by mistake."}</span>
                {canManage && <div><button type="button" className="g-btn g-btn-primary g-btn-sm" onClick={() => setPopup({ kind: "fit", row: null })}><Plus size={14} /> Add part</button></div>}
              </div>
            ) : box.measured && (
              <table className="g-table cpd-table csp-fit">
                <thead><tr><th>Part</th><th className="s-pn ctl-hide-sm">Part number</th><th className="s-app ctl-hide-md">Applies to</th><th className="s-ev ctl-hide-md">How we know</th><th className="s-price">List price</th>{canManage && <th className="s-acts"><span className="ctl-sr">Actions</span></th>}</tr></thead>
                <tbody>
                  {list.items.map(p => {
                    const open = () => router.push(`/dashboard/catalogue/parts/${p.id}`)
                    const why = [p.evidence_note, p.evidence_source && `(${p.evidence_source})`].filter(Boolean).join(" ")
                    return (
                      <tr key={p.fitment_id} className="cpd-row" tabIndex={0} aria-label={`Open ${p.name}`} onClick={open} onKeyDown={e => { if (e.key === "Enter" && e.target === e.currentTarget) open() }}>
                        <td><span className="cpd-model">
                          <span className={`cpd-fit${p.fits ? "" : " is-no"}`} title={p.fits ? "Fits" : "Does not fit"}>{p.fits ? <Check size={14} /> : <X size={14} />}</span>
                          <span className="cpd-two"><strong title={p.name}>{p.name}</strong><small title={tierOf(p).help}>{p.superseded_by_id ? "Replaced · " : ""}<span className="ctl-only-sm">{p.oem_pn} · </span>{[p.brand, tierOf(p).label].filter(Boolean).join(" · ")}</small></span>
                        </span></td>
                        <td className="ctl-hide-sm"><span className="cpd-clip g-mono" title={p.oem_pn}>{p.oem_pn}</span></td>
                        <td className="ctl-hide-md"><span className="cpd-clip" title={appliesTo(p)}>{appliesTo(p)}</span></td>
                        <td className="ctl-hide-md"><span className="cpd-clip" title={why}>{why || "—"}</span></td>
                        <td className="csp-num">{Number(p.list_price) > 0 ? formatCurrency(Number(p.list_price), p.currency) : "Not set"}</td>
                        {canManage && (
                          <td className="ctl-acts csp-num" onClick={e => e.stopPropagation()}>
                            <button type="button" onClick={() => setPopup({ kind: "fit", row: p })} aria-label={`Edit how ${p.name} fits`} title="Edit"><Pencil size={15} /></button>
                            <button type="button" className="is-del" onClick={() => setPopup({ kind: "unfit", row: p })} aria-label={`Unlink ${p.name}`} title="Unlink"><Trash2 size={15} /></button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            ))}

            {tab === "photos" && (images.length === 0 ? (
              <div className="ctl-empty">
                <span className="ctl-empty-ic" aria-hidden="true"><ImageOff size={34} strokeWidth={1.6} /></span>
                <strong>No photo of this model yet</strong>
                <span>Look for freely licensed photos on Wikimedia Commons. They show the model in general, not a particular vehicle.</span>
                {canManage && <div><button type="button" className="g-btn g-btn-primary g-btn-sm" disabled={finding} onClick={findPhotos}><ImagePlus size={14} /> {finding ? "Searching…" : "Find photos"}</button></div>}
              </div>
            ) : box.measured && (
              <div className="csp-photos" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
                {photos.items.map(i => (
                  <figure key={i.id}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={i.url} alt={i.depicts_exact_item ? name : `${name} (representative photo)`} loading="lazy" />
                    <figcaption title={[i.attribution, i.rights].filter(Boolean).join(" · ")}>
                      <span>{i.depicts_exact_item ? "Exact item" : "Representative"} · {i.source_url ? <a href={i.source_url} target="_blank" rel="noreferrer">{i.source}</a> : i.source}</span>
                      <small>{[i.attribution, i.rights].filter(Boolean).join(" · ")}</small>
                    </figcaption>
                    {canManage && <button type="button" onClick={() => setPopup({ kind: "photo", row: i })} aria-label="Remove this photo" title="Remove"><Trash2 size={14} /></button>}
                  </figure>
                ))}
              </div>
            ))}

            {tab === "details" && (
              <dl className="csp-facts">
                {FACTS.filter(([, v]) => v).map(([k, v]) => (
                  <div key={k}><dt>{k}</dt><dd title={v!}>{k === "Source" && m.source_url ? <a href={m.source_url} target="_blank" rel="noreferrer">{v}</a> : v}</dd></div>
                ))}
              </dl>
            )}
          </div>

          <footer className="cpd-foot">
            <span role="status">
              {tab === "photos" ? (images.length ? `${photos.from + 1}–${photos.to} of ${images.length} photo${images.length === 1 ? "" : "s"}` : "0 photos")
                : tab === "details" ? `From ${m.source_name}` : rows.length ? `${list.from + 1}–${list.to} of ${rows.length} part${rows.length === 1 ? "" : "s"}` : "0 parts"}
            </span>
            {tab === "photos" ? <Pager page={photos.pg} pages={photos.pages} onPage={setPage} /> : tab !== "details" && <Pager page={list.pg} pages={list.pages} onPage={setPage} />}
          </footer>
          {toast && <div className={`ctl-toast${toast.err ? " is-err" : ""}`} role={toast.err ? "alert" : "status"}>{toast.text}<button type="button" onClick={() => setToast(null)} aria-label="Dismiss"><X size={13} /></button></div>}
        </section>
      </main>

      {popup?.kind === "edit" && <ModelDialog row={m} markets={[m.market]} onClose={close} onSaved={done} />}
      {popup?.kind === "delete" && <DeleteDialog what="models" id={m.id} name={name} fits={compatible.length} onClose={close} onDone={() => router.push("/dashboard/catalogue")} />}
      {popup?.kind === "fit" && <FitmentDialog modelId={m.id} modelName={name} row={popup.row} fits={tab !== "nofit"} onClose={close}
        onSaved={(text, fits) => { pick(fits ? "fits" : "nofit"); done(text) }} />}
      {popup?.kind === "unfit" && <ConfirmDialog title={`Unlink ${popup.row.name}?`} submit="Unlink part" onClose={close}
        run={() => send(`fitment/${popup.row.fitment_id}`, "DELETE")} onDone={() => done(`${popup.row.name} unlinked.`)}>
        The catalogue will no longer say whether this part fits the {name}. The part itself stays.</ConfirmDialog>}
      {popup?.kind === "photo" && <ConfirmDialog title="Remove this photo?" submit="Remove photo" onClose={close}
        run={() => send(`media/${popup.row.id}`, "DELETE")} onDone={() => { setPage(0); done("Photo removed.") }}>
        It comes off this model only. You can look for photos again later.</ConfirmDialog>}
    </>
  )
}
