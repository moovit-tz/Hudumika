import { auth } from "@/lib/auth"
import { redirect, notFound } from "next/navigation"
import { can } from "@/lib/permissions"
import { angaGet, type AngaRow } from "@/lib/hudumika/anga"
import { HudumikaError } from "@/lib/hudumika/client"
import { getWorkspace } from "@/lib/data/workspace"
import { PrintButton } from "./_print-button"
import { buildPageMetadata } from "@/lib/seo"

export const metadata = buildPageMetadata({
  title: "ATA 106 — Material Certification",
  description: "ATA 106 — Material Certification workspace inside Gulax Aviation MRO & ANGA trace-controlled inventory.",
  index: false,
})
const or404 = (e: unknown): never => { if (e instanceof HudumikaError && e.status === 404) notFound(); throw e }

export const dynamic = "force-dynamic"

export default async function Ata106Page({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session) redirect("/login")
  if (!can(session.user.role, "view:anga")) redirect("/dashboard")

  const { id } = await params
  type Cert = { id: string; type: string; issuingAuthority: string | null; formNumber: string | null; issueDate: Date | null; expiryDate: Date | null }
  const { certificates, traceChain: chain, ...unit } = await angaGet<{ certificates: Cert[]; traceChain: AngaRow[]; [k: string]: AngaRow }>(`/stock-units/${encodeURIComponent(id)}`).catch(or404)
  const [part, ws] = await Promise.all([angaGet<AngaRow>(`/parts/${encodeURIComponent(unit.partId)}`).catch(() => null), getWorkspace()])
  const traceChain = [...(chain ?? [])].sort((a: { sequence: number }, b: { sequence: number }) => a.sequence - b.sequence)
  const company = { name: ws.company?.name ?? "" }

  return (
    <div style={{ maxWidth: 800, margin: "0 auto", padding: 32, fontFamily: "Georgia, serif", color: "#111" }}>
      <style>{`
        @media print {
          body { background: white; }
          .no-print { display: none !important; }
        }
        table { width: 100%; border-collapse: collapse; margin-top: 8px; }
        th, td { border: 1px solid #999; padding: 6px 10px; text-align: left; font-size: 13px; }
        th { background: #f0f0f0; }
      `}</style>

      <PrintButton />

      <h1 style={{ textAlign: "center", fontSize: 20, marginBottom: 4 }}>MATERIAL CERTIFICATION — ATA SPECIFICATION 106</h1>
      <p style={{ textAlign: "center", fontSize: 13, color: "#555", marginBottom: 24 }}>Issued by {company?.name ?? "Gulax"}</p>

      <table>
        <tbody>
          <tr><th style={{ width: "30%" }}>Part Number</th><td>{part?.pn ?? "—"}</td></tr>
          <tr><th>Description</th><td>{part?.description ?? "—"}</td></tr>
          <tr><th>Manufacturer</th><td>{part?.manufacturer ?? "—"}</td></tr>
          <tr><th>Serial / Lot Number</th><td>{unit.serial ?? unit.lotNumber ?? "—"}</td></tr>
          <tr><th>Quantity</th><td>{unit.quantity}</td></tr>
          <tr><th>Condition</th><td>{unit.condition}</td></tr>
          <tr><th>Ownership</th><td>{unit.ownership}</td></tr>
          <tr><th>Customs Status</th><td>{unit.customsStatus}</td></tr>
          {part?.rotable && (
            <>
              <tr><th>TSN / CSN</th><td>{unit.tsnHours ?? "—"}h / {unit.csnCycles ?? "—"} cycles</td></tr>
              <tr><th>TSO / CSO</th><td>{unit.tsoHours ?? "—"}h / {unit.csoCycles ?? "—"} cycles</td></tr>
            </>
          )}
        </tbody>
      </table>

      <h2 style={{ fontSize: 15, marginTop: 28 }}>Linked Certificates</h2>
      {certificates.length === 0 ? (
        <p style={{ fontSize: 13, color: "#777" }}>No certificates on file.</p>
      ) : (
        <table>
          <thead><tr><th>Type</th><th>Issuing Authority</th><th>Form #</th><th>Issue Date</th><th>Expiry</th></tr></thead>
          <tbody>
            {certificates.map(c => (
              <tr key={c.id}>
                <td>{c.type}</td>
                <td>{c.issuingAuthority ?? "—"}</td>
                <td>{c.formNumber ?? "—"}</td>
                <td>{c.issueDate ? new Date(c.issueDate).toLocaleDateString() : "—"}</td>
                <td>{c.expiryDate ? new Date(c.expiryDate).toLocaleDateString() : "No expiry"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h2 style={{ fontSize: 15, marginTop: 28 }}>Trace Chain</h2>
      {traceChain.length === 0 ? (
        <p style={{ fontSize: 13, color: "#777" }}>No trace chain recorded.</p>
      ) : (
        <table>
          <thead><tr><th>#</th><th>From</th><th>To</th><th>Type</th><th>Date</th></tr></thead>
          <tbody>
            {traceChain.map((hop, i) => (
              <tr key={hop.id}>
                <td>{i + 1}</td>
                <td>{hop.fromParty ?? "—"}</td>
                <td>{hop.toParty ?? "—"}</td>
                <td>{hop.hopType ?? "—"}</td>
                <td>{hop.occurredAt ? new Date(hop.occurredAt).toLocaleDateString() : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <div style={{ marginTop: 48, display: "flex", justifyContent: "space-between", fontSize: 13 }}>
        <div>
          <div style={{ borderTop: "1px solid #333", width: 220, marginTop: 32, paddingTop: 4 }}>
            Authorised Signatory — {session.user.name ?? session.user.email}
          </div>
        </div>
        <div>Date: {new Date().toLocaleDateString()}</div>
      </div>

      <p style={{ fontSize: 11, color: "#999", marginTop: 24 }}>
        Rendered as a printable page (browser print-to-PDF) — no server-side PDF pipeline exists in this codebase yet.
      </p>
    </div>
  )
}
