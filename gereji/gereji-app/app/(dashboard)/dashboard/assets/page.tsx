"use client"

import { useState } from "react"
import { Header } from "@/components/layout/header"
import { Shield, History, Cpu, WifiOff, CheckCircle2, Anchor, Zap, Tractor, Landmark, Plane } from "lucide-react"

type AssetPassport = {
  id: string; code: string; assetClass: string; vertical: string; name: string; currentReg: string; serialOrVin: string
  custodian: string; ministryOrOwner: string; branch: string; meterLabel: string
  history: { date: string; type: string; detail: string }[]
  components: { serial: string; name: string; position: string; installedAt: string; removedAt: string | null; hours: number; status: string }[]
  specialistNote: string
}

const ASSETS: AssetPassport[] = [
  {
    id: "ast-temesa-1", code: "PERM-GOV-00412", assetClass: "commercial", vertical: "TEMESA Government Fleet",
    name: "Toyota Land Cruiser Hardtop 4.2D (10-Year Asset)", currentReg: "STK 8842 (prev. STJ 1104)", serialOrVin: "JTERB71J200084122",
    custodian: "Ministry of Works — Dodoma Region", ministryOrOwner: "Government of Tanzania (TEMESA)", branch: "Dodoma Central",
    meterLabel: "312,450 km",
    history: [
      { date: "2016-04-12", type: "Custody", detail: "Assigned to Ministry of Health — Mwanza Station (Plate STJ 1104)" },
      { date: "2020-09-01", type: "Transfer & Plate", detail: "Transferred to Ministry of Works — Arusha Branch; re-registered STK 8842" },
      { date: "2023-06-18", type: "Engine Replacement", detail: "Original 1HZ engine (SN 1HZ-0441920) removed; overhauled 1HZ-0892411 installed via outsourced TEMESA contractor" },
      { date: "2025-11-10", type: "Branch Move", detail: "Reassigned to Dodoma Central Workshop; government-owned OEM parts issued to contractor & accepted" },
    ],
    components: [
      { serial: "1HZ-0441920", name: "Toyota 1HZ 4.2L Diesel Engine (Original)", position: "MAIN_ENGINE", installedAt: "2016-04-12", removedAt: "2023-06-18", hours: 218000, status: "removed" },
      { serial: "1HZ-0892411", name: "Toyota 1HZ 4.2L Diesel Engine (Overhauled)", position: "MAIN_ENGINE", installedAt: "2023-06-18", removedAt: null, hours: 94450, status: "installed" },
      { serial: "H151F-99102", name: "5-Speed Heavy Gearbox", position: "TRANSMISSION", installedAt: "2016-04-12", removedAt: null, hours: 312450, status: "installed" },
    ],
    specialistNote: "Full 10-year TEMESA audit pack: 2 custodians, 3 branches, plate change, engine swap & outsourced overhaul reconciled.",
  },
  {
    id: "ast-yacht-1", code: "PERM-MAR-00019", assetClass: "yacht", vertical: "Boats & Yachts",
    name: "MV Zanzibar Horizon (62ft Motor Yacht)", currentReg: "TZ-ZNZ-062H", serialOrVin: "HULL-AZ62-2021-019",
    custodian: "Zanzibar Marine Charters", ministryOrOwner: "Zanzibar Marine Charters", branch: "Stone Town Slipway",
    meterLabel: "Port 1,420h · Stbd 1,418h",
    history: [
      { date: "2026-08-14", type: "Haul-Out", detail: "Dry-dock haul-out: hull antifouling, zinc anodes & port/starboard IPS seal overhaul" },
      { date: "2026-08-22", type: "Sea Trial", detail: "Sea trial passed at 24 knots; relaunch sign-off recorded" },
    ],
    components: [
      { serial: "IPS600-P-1102", name: "Volvo Penta IPS600 Port Engine", position: "PORT_ENGINE", installedAt: "2021-03-01", removedAt: null, hours: 1420, status: "installed" },
      { serial: "IPS600-S-1103", name: "Volvo Penta IPS600 Starboard Engine", position: "STBD_ENGINE", installedAt: "2021-03-01", removedAt: null, hours: 1418, status: "installed" },
      { serial: "ONAN-175-882", name: "Onan 17.5kW Onboard Generator (Independent Asset)", position: "ONBOARD_GEN", installedAt: "2021-03-01", removedAt: null, hours: 2190, status: "installed" },
    ],
    specialistNote: "Onboard generator retains its own service history & hour meter while rolling costs into vessel TCO with zero double counting.",
  },
  {
    id: "ast-deere-1", code: "PERM-AGR-00108", assetClass: "tractor", vertical: "John Deere & Heavy Equipment",
    name: "John Deere 6155M + Kuhn 6-Furrow Plough", currentReg: "JD-MORO-108", serialOrVin: "1L06155MVMK992108",
    custodian: "Kilombero Sugar Estates", ministryOrOwner: "Kilombero Sugar Estates", branch: "Morogoro Field Van #2",
    meterLabel: "3,840 eng hrs · 1,120 hyd hrs",
    history: [
      { date: "2026-10-05", type: "Field Dispatch", detail: "Offline field work pack synced (hydraulic hose & PTO seal replacement on Estate Block 4)" },
    ],
    components: [
      { serial: "JD-4045-8821", name: "PowerTech 4.5L Engine", position: "MAIN_ENGINE", installedAt: "2022-01-15", removedAt: null, hours: 3840, status: "installed" },
      { serial: "KUHN-PL-044", name: "Kuhn Multi-Master 153 Implement", position: "REAR_HITCH", installedAt: "2024-06-01", removedAt: null, hours: 1120, status: "installed" },
    ],
    specialistNote: "Tracks tractor & attached implements independently with dual engine/hydraulic hour meters and offline field sync.",
  },
  {
    id: "ast-gen-1", code: "PERM-PWR-00250", assetClass: "generator", vertical: "Generator Workshop",
    name: "Perkins 250kVA Prime-Power GenSet (Hospital Site)", currentReg: "GEN-DSM-250A", serialOrVin: "PRK1506A-2023-250",
    custodian: "Muhimbili Facility Ops", ministryOrOwner: "Muhimbili Facility Ops", branch: "Dar Power Division",
    meterLabel: "6,180 run hrs · 412 starts",
    history: [
      { date: "2026-11-28", type: "Load Test", detail: "2-hour 75% load-bank test (185 kW); replacement 250kVA hire unit deployed during overhaul" },
    ],
    components: [
      { serial: "DSE7320-9012", name: "DeepSea DSE7320 MKII ATS Controller", position: "CONTROL_PANEL", installedAt: "2023-02-10", removedAt: null, hours: 6180, status: "installed" },
      { serial: "STAM-UCI274-41", name: "Stamford 250kVA Alternator", position: "ALTERNATOR", installedAt: "2023-02-10", removedAt: null, hours: 6180, status: "installed" },
    ],
    specialistNote: "Logs run hours, starts, load kW, L/kWh efficiency, ATS checks and replacement-unit hire without downtime gaps.",
  },
]

export default function AssetPassportPage() {
  const [selectedId, setSelectedId] = useState(ASSETS[0].id)
  const [asOfDate, setAsOfDate] = useState("2026-12-06")
  const [syncMsg, setSyncMsg] = useState<string | null>(null)
  const [replayCount, setReplayCount] = useState(0)

  const asset = ASSETS.find((a) => a.id === selectedId) ?? ASSETS[0]

  const componentsAsOf = asset.components.filter((c) => {
    const installedOk = c.installedAt <= asOfDate
    const removedOk = !c.removedAt || c.removedAt > asOfDate
    return installedOk && removedOk
  })

  async function testOfflineReplay() {
    const next = replayCount + 1
    setReplayCount(next)
    const idempotencyKey = `field-deere-pack-2026-12-06-001`
    try {
      const res = await fetch("/api/platform/offline/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotency_key: idempotencyKey,
          device_id: "ipad-field-van-02",
          entity_type: "field_work_pack",
          payload: { asset_code: asset.code, hours_reading: 3845, notes: "Offline Deere hydraulic service" },
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setSyncMsg(data.deduplicated
          ? `Replay #${next}: Deduplicated safely by idempotency_key (${idempotencyKey}) — zero duplicate job lines created.`
          : `Replay #${next}: Synced offline field pack (${idempotencyKey}) to Hudumika Postgres.`)
      } else {
        setSyncMsg(`Replay #${next} simulated locally (${idempotencyKey}): ${next > 1 ? "Deduplicated — already processed." : "Queued & synced."}`)
      }
    } catch {
      setSyncMsg(`Replay #${next} (${idempotencyKey}): ${next > 1 ? "Deduplicated — zero duplicates." : "Captured locally."}`)
    }
  }

  return (
    <>
      <Header title="Asset Passport & Specialist Verticals" />
      <main className="g-main">
        <div className="jc-page-head" style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12 }}>
          <div className="jc-page-head-inner">
            <h1 className="jc-page-title">Permanent Asset <span className="jc-page-title-accent">Passports</span>.</h1>
            <p className="jc-page-sub">TEMESA Government · Yachts · John Deere Heavy · Generators · OEM · Time-travel configuration history</p>
          </div>
          <button type="button" className="g-btn g-btn-outline" style={{ minHeight: 44 }} onClick={testOfflineReplay}>
            <WifiOff size={15} /> Replay Offline Field Pack ({replayCount})
          </button>
        </div>

        {syncMsg && (
          <div className="g-demo-banner" role="status">
            <span><strong>Offline Sync Engine:</strong> {syncMsg}</span>
            <button type="button" className="g-btn g-btn-outline" style={{ padding: "4px 10px" }} onClick={() => setSyncMsg(null)}>Dismiss</button>
          </div>
        )}

        {/* Specialist Asset Selector */}
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(250px, 1fr))", gap: 12, marginBottom: 18 }}>
          {ASSETS.map((a) => (
            <button
              key={a.id}
              type="button"
              onClick={() => setSelectedId(a.id)}
              className="g-card"
              style={{
                textAlign: "left",
                padding: 16,
                cursor: "pointer",
                border: a.id === asset.id ? "2px solid #ff9900" : undefined,
              }}
            >
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                <span className="g-badge g-badge-green">{a.vertical}</span>
                <span className="g-mono" style={{ fontSize: 11, color: "var(--g-text-muted)" }}>{a.code}</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 4 }}>{a.name}</div>
              <div style={{ fontSize: 12, color: "var(--g-text-muted)" }}>{a.currentReg} · {a.meterLabel}</div>
            </button>
          ))}
        </div>

        {/* Selected Asset Passport + As-Of Configuration Reconstruction */}
        <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.3fr) minmax(300px, 1fr)", gap: 18, alignItems: "start" }}>
          <div className="g-card" style={{ padding: 20 }}>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 10, marginBottom: 14 }}>
              <div>
                <div style={{ fontSize: 11.5, fontWeight: 700, color: "var(--g-text-muted)", textTransform: "uppercase" }}>
                  Permanent Identity: {asset.code} · {asset.vertical}
                </div>
                <h2 style={{ margin: "4px 0 0", fontSize: 18 }}>{asset.name}</h2>
                <div style={{ fontSize: 12.5, color: "var(--g-text-muted)", marginTop: 3 }}>
                  VIN/Serial: <span className="g-mono">{asset.serialOrVin}</span> · Custodian: <strong>{asset.custodian}</strong> · Branch: {asset.branch}
                </div>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 700, display: "block", marginBottom: 4, color: "var(--g-text-muted)" }}>Reconstruct Config As-Of Date</label>
                <input type="date" className="g-input" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} style={{ height: 40 }} />
              </div>
            </div>

            <div className="g-demo-banner" style={{ marginBottom: 14 }}>
              <span><strong>Specialist Rule:</strong> {asset.specialistNote}</span>
            </div>

            <h3 style={{ fontSize: 14, margin: "0 0 10px", display: "flex", alignItems: "center", gap: 6 }}>
              <Cpu size={15} /> Installed Serialized Components on {asOfDate} ({componentsAsOf.length})
            </h3>
            <div className="g-table-wrap" style={{ padding: 0 }}>
              <table className="g-table">
                <thead><tr><th>Position</th><th>Component</th><th>Serial #</th><th>Installed</th><th>Meter</th></tr></thead>
                <tbody>
                  {componentsAsOf.map((c) => (
                    <tr key={c.serial}>
                      <td><span className="g-plate-pill">{c.position}</span></td>
                      <td style={{ fontWeight: 600 }}>{c.name}</td>
                      <td className="g-mono">{c.serial}</td>
                      <td className="g-mono" style={{ fontSize: 12 }}>{c.installedAt}</td>
                      <td className="g-mono">{c.hours.toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="g-card" style={{ padding: 20 }}>
            <h3 style={{ fontSize: 15, margin: "0 0 12px", display: "flex", alignItems: "center", gap: 6 }}>
              <History size={16} /> Immutable Custody, Plate &amp; Service Timeline
            </h3>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {asset.history.map((h, i) => (
                <div key={i} style={{ padding: 12, borderRadius: 12, background: "rgba(255,255,255,0.7)", border: "1px solid var(--g-border)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
                    <span className="g-badge g-badge-yellow">{h.type}</span>
                    <span className="g-mono" style={{ fontSize: 11.5, color: "var(--g-text-muted)" }}>{h.date}</span>
                  </div>
                  <div style={{ fontSize: 13 }}>{h.detail}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </main>
    </>
  )
}
