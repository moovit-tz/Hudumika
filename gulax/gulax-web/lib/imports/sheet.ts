import "server-only"
import ExcelJS from "exceljs"
import { IMPORT_SPECS, IMPORT_MAX_ROWS, type ImportKind } from "./fields"

/** Reading uploaded spreadsheets (CSV or .xlsx) into plain text rows, and writing the import templates. */

export type ParsedSheet = { name: string; headers: string[]; rows: string[][]; total: number; truncated: boolean }

export const MAX_FILE_BYTES = 5 * 1024 * 1024
const MAX_COLS = 80

/** RFC 4180 CSV: quoted fields, doubled quotes, newlines inside quotes. Detects ; or tab separators. */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, "")
  const first = src.split(/\r?\n/, 1)[0] ?? ""
  const sep = [",", ";", "\t"].map(c => [c, first.split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0]
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"') { if (src[i + 1] === '"') { field += '"'; i++ } else quoted = false }
      else field += ch
    } else if (ch === '"' && field === "") quoted = true
    else if (ch === sep) { row.push(field); field = "" }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++
      row.push(field); rows.push(row); row = []; field = ""
    } else field += ch
  }
  if (field !== "" || row.length) { row.push(field); rows.push(row) }
  return rows
}

/** One Excel cell as the text a person would type: dates as YYYY-MM-DD, numbers unformatted. */
function cellText(c: ExcelJS.Cell): string {
  const v = c.value as unknown
  if (v === null || v === undefined) return ""
  if (v instanceof Date) return v.toISOString().slice(0, 10)
  if (typeof v === "number" || typeof v === "boolean") return String(v)
  if (typeof v === "object") {
    const o = v as { result?: unknown; richText?: { text: string }[]; text?: string; error?: string }
    if (o.result instanceof Date) return o.result.toISOString().slice(0, 10)
    if (o.result !== undefined && o.result !== null) return String(o.result)
    if (o.richText) return o.richText.map(r => r.text).join("")
    if (typeof o.text === "string") return o.text
    if (o.error) return ""
  }
  return c.text ?? ""
}

function shape(name: string, grid: string[][], max: number): ParsedSheet {
  const trimmed = grid.map(r => r.slice(0, MAX_COLS).map(v => String(v ?? "").trim()))
  const nonEmpty = trimmed.filter(r => r.some(v => v !== ""))
  const [head = [], ...body] = nonEmpty
  const width = Math.max(head.length, ...body.slice(0, 50).map(r => r.length))
  const headers = Array.from({ length: width }, (_, i) => head[i] || `Column ${i + 1}`)
  return { name, headers, rows: body.slice(0, max).map(r => headers.map((_, i) => r[i] ?? "")), total: body.length, truncated: body.length > max }
}

export async function readSpreadsheet(fileName: string, bytes: ArrayBuffer, max = IMPORT_MAX_ROWS): Promise<ParsedSheet[]> {
  const lower = fileName.toLowerCase()
  if (lower.endsWith(".csv") || lower.endsWith(".txt") || lower.endsWith(".tsv")) {
    return [shape(fileName.replace(/\.[^.]+$/, ""), parseCsv(new TextDecoder("utf-8").decode(bytes)), max)]
  }
  if (lower.endsWith(".xls")) throw Object.assign(new Error("Old .xls files can't be read. In Excel choose Save As › Excel Workbook (.xlsx) or CSV, then upload that."), { status: 400 })
  if (!lower.endsWith(".xlsx") && !lower.endsWith(".xlsm")) throw Object.assign(new Error("Upload a .xlsx or .csv file."), { status: 400 })
  const wb = new ExcelJS.Workbook()
  try { await wb.xlsx.load(bytes) }
  catch { throw Object.assign(new Error("This file couldn't be opened as an Excel workbook. Save it again as .xlsx or CSV and retry."), { status: 400 }) }
  const sheets: ParsedSheet[] = []
  wb.eachSheet(ws => {
    if (ws.state && ws.state !== "visible") return
    const grid: string[][] = []
    ws.eachRow({ includeEmpty: false }, row => {
      if (grid.length > max + 5) return
      const out: string[] = []
      row.eachCell({ includeEmpty: true }, (c, col) => { if (col <= MAX_COLS) out[col - 1] = cellText(c) })
      grid.push(Array.from(out, v => v ?? ""))
    })
    const s = shape(ws.name, grid, max)
    if (s.headers.length) sheets.push(s)
  })
  if (!sheets.length) throw Object.assign(new Error("This workbook has no rows to import."), { status: 400 })
  return sheets
}

/** A template for one list: the headings, an example row, and a sheet explaining each column. */
export async function buildTemplate(kind: ImportKind, format: "xlsx" | "csv"): Promise<{ body: Uint8Array; type: string; name: string }> {
  const spec = IMPORT_SPECS[kind]
  const name = `gulax-${kind}-template.${format}`
  if (format === "csv") {
    const q = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
    const csv = "﻿" + [spec.fields.map(f => q(f.label)).join(","), spec.fields.map(f => q(f.example)).join(",")].join("\r\n") + "\r\n"
    return { body: new TextEncoder().encode(csv), type: "text/csv; charset=utf-8", name }
  }
  const wb = new ExcelJS.Workbook()
  wb.creator = "Gulax"
  const ws = wb.addWorksheet(spec.title, { views: [{ state: "frozen", ySplit: 1 }] })
  ws.columns = spec.fields.map(f => ({ header: f.label, key: f.key, width: Math.max(14, Math.min(40, f.label.length + 4, f.example.length + 4)) }))
  ws.addRow(Object.fromEntries(spec.fields.map(f => [f.key, f.type === "number" || f.type === "int" ? (f.example === "" ? null : Number(f.example)) : f.example])))
  const head = ws.getRow(1)
  head.font = { bold: true }
  head.eachCell((c, col) => {
    const f = spec.fields[col - 1]
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: f.required ? "FFFDE7D6" : "FFF1F1EF" } }
    c.note = [f.required ? "Required." : "Optional.", f.hint, f.options ? `One of: ${f.options.map(o => o.label).join(", ")}` : ""].filter(Boolean).join(" ")
  })
  spec.fields.forEach((f, i) => {
    if (!f.options) return
    const letter = ws.getColumn(i + 1).letter
    for (let r = 2; r <= 301; r++) {
      ws.getCell(`${letter}${r}`).dataValidation = { type: "list", allowBlank: true, showErrorMessage: false, formulae: [`"${f.options.map(o => o.label).join(",")}"`] }
    }
  })
  const help = wb.addWorksheet("How to fill")
  help.columns = [{ header: "Column", width: 24 }, { header: "Required", width: 10 }, { header: "What to put", width: 70 }, { header: "Example", width: 30 }]
  help.getRow(1).font = { bold: true }
  for (const f of spec.fields) {
    help.addRow([f.label, f.required ? "Yes" : "", [f.hint, f.options ? `One of: ${f.options.map(o => o.label).join(", ")}.` : "", f.type === "date" ? "YYYY-MM-DD or DD/MM/YYYY." : ""].filter(Boolean).join(" ") || (f.type === "number" ? "A number." : "Text."), f.example])
  }
  help.addRow([])
  help.addRow(["Matching", "", spec.matchHint])
  help.addRow(["Size", "", `Up to ${IMPORT_MAX_ROWS} rows per import. Only the first sheet with headings is read unless you choose another.`])
  const buf = await wb.xlsx.writeBuffer()
  return { body: new Uint8Array(buf as ArrayBuffer), type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", name }
}
