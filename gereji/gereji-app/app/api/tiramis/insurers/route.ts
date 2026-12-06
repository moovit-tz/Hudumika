import { NextResponse } from "next/server"

// Tanzania-licensed motor insurance companies (source: TIRA tira.go.tz)
export const TZ_INSURERS = [
  "AAR Insurance Tanzania",
  "Africau General Insurance",
  "Alliance Life Assurance",
  "Amana Takaful Insurance",
  "APA Insurance Tanzania",
  "Britam Insurance Tanzania",
  "Bumaco Insurance",
  "CIC Africa General Insurance",
  "Concord Insurance Tanzania",
  "Corporate Insurance Tanzania",
  "Excel Insurance",
  "GA Insurance Tanzania",
  "Heritage Insurance Tanzania",
  "Innovations Insurance",
  "Jubilee Insurance Tanzania",
  "Mayfair Insurance Tanzania",
  "MGen Insurance",
  "Metropolitan Life Insurance",
  "MHL Insurance",
  "Millennium Insurance",
  "Mwananga Insurance",
  "NIC Insurance Tanzania",
  "Phoenix of Tanzania Assurance",
  "Pioneer Insurance",
  "Prudential Insurance Tanzania",
  "Resolution Insurance Tanzania",
  "Sanlam Life Insurance Tanzania",
  "STRATEGIS Insurance",
  "Tanzania National Reinsurance",
  "TNBS Insurance",
  "UAP Insurance Tanzania",
  "Zamara Insurance",
  "ZEP-RE (PTA Reinsurance)",
]

export async function GET() {
  return NextResponse.json(TZ_INSURERS)
}
