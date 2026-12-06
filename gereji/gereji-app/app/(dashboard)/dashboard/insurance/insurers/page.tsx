import { Header } from "@/components/layout/header"
import { Shield } from "lucide-react"

const INSURERS = [
  { name: "AAR Insurance Tanzania",           type: "General", status: "Active", speciality: "Health & Motor" },
  { name: "APA Insurance Tanzania",           type: "General", status: "Active", speciality: "Motor & Fire" },
  { name: "Jubilee Insurance Tanzania",       type: "Composite", status: "Active", speciality: "Motor & Life" },
  { name: "STRATEGIS Insurance",              type: "General", status: "Active", speciality: "Motor & Engineering" },
  { name: "GA Insurance Tanzania",            type: "General", status: "Active", speciality: "Motor & Marine" },
  { name: "Britam Insurance Tanzania",        type: "Composite", status: "Active", speciality: "Motor & Health" },
  { name: "UAP Insurance Tanzania",           type: "General", status: "Active", speciality: "Motor & Property" },
  { name: "Heritage Insurance Tanzania",      type: "General", status: "Active", speciality: "Motor & Fire" },
  { name: "Mayfair Insurance Tanzania",       type: "General", status: "Active", speciality: "Motor & Aviation" },
  { name: "Phoenix of Tanzania Assurance",    type: "Life",    status: "Active", speciality: "Life & Motor" },
  { name: "NIC Insurance Tanzania",           type: "General", status: "Active", speciality: "Motor & Marine" },
  { name: "CIC Africa General Insurance",     type: "General", status: "Active", speciality: "Motor & Agri" },
  { name: "Amana Takaful Insurance",          type: "Takaful", status: "Active", speciality: "Islamic Motor Cover" },
  { name: "Resolution Insurance Tanzania",    type: "General", status: "Active", speciality: "Motor & Health" },
  { name: "Excel Insurance",                  type: "General", status: "Active", speciality: "Motor & Property" },
  { name: "Pioneer Insurance",                type: "General", status: "Active", speciality: "Motor & Fire" },
  { name: "Bumaco Insurance",                 type: "General", status: "Active", speciality: "Motor" },
  { name: "Corporate Insurance Tanzania",     type: "General", status: "Active", speciality: "Motor & Liability" },
  { name: "Concord Insurance Tanzania",       type: "General", status: "Active", speciality: "Motor & Marine" },
  { name: "Innovations Insurance",            type: "General", status: "Active", speciality: "Motor & Health" },
  { name: "MHL Insurance",                    type: "General", status: "Active", speciality: "Motor" },
  { name: "Millennium Insurance",             type: "General", status: "Active", speciality: "Motor & Property" },
  { name: "MGen Insurance",                   type: "General", status: "Active", speciality: "Motor & Health" },
  { name: "Mwananga Insurance",               type: "General", status: "Active", speciality: "Motor" },
  { name: "Tanzania Reinsurance Company",     type: "Re-insurer", status: "Active", speciality: "Reinsurance" },
  { name: "East Africa Reinsurance (TZ)",     type: "Re-insurer", status: "Active", speciality: "Reinsurance" },
  { name: "Grand Reinsurance Tanzania",       type: "Re-insurer", status: "Active", speciality: "Reinsurance" },
]

const TYPE_COLORS: Record<string, string> = {
  General: "ins-badge-comp", Composite: "ins-badge-tpft", Life: "ins-badge-tpo",
  Takaful: "ins-badge-act", "Re-insurer": "g-badge-gray",
}

export default function InsurersPage() {
  return (
    <>
      <Header title="TIRA Licensed Insurers" />
      <main className="g-main">
        <div className="g-page-actions">
          <div className="g-page-title-group">
            <Shield size={18} />
            <span>{INSURERS.length} licensed entities · Source: TIRA tira.go.tz</span>
          </div>
        </div>

        <div className="ins-insurers-grid">
          {INSURERS.map(ins => (
            <div key={ins.name} className="g-card ins-insurer-card">
              <div className="ins-insurer-name">{ins.name}</div>
              <div className="ins-insurer-meta">
                <span className={`ins-cover-badge ${TYPE_COLORS[ins.type] ?? "g-badge-gray"}`}>{ins.type}</span>
                <span className="ins-insurer-spec">{ins.speciality}</span>
              </div>
              <div className="ins-insurer-status">
                <span className="g-badge g-badge-green">Active 2026</span>
              </div>
            </div>
          ))}
        </div>

        <div className="ins-tira-note">
          <Shield size={14} />
          Regulated by the Tanzania Insurance Regulatory Authority (TIRA) · tira.go.tz · +255 26 232 1180
        </div>
      </main>
    </>
  )
}
