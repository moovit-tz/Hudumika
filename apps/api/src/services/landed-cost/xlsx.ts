/**
 * The estimate as an .xlsx workbook with live formulas, so a clearing officer
 * can still adjust a rate in Excel and see the totals move.
 *
 * A minimal OOXML writer on fflate (already an API dependency) rather than a
 * spreadsheet library: the web app deliberately avoids the npm `xlsx`
 * package (CVE-2023-30533, see apps/web/src/lib/xlsx-read.ts), and a flat
 * sheet of strings, numbers and formulas is all this needs.
 *
 * Sheet 1 "Landed cost": each charge is Qty × Rate (or Basis × Rate% for a
 * percentage), TZS = USD × the exchange-rate cell, section and grand totals
 * are SUM formulas. Sheet 2 "Invoice lines": FOB = Qty × Unit price.
 * Excel recalculates on open (fullCalcOnLoad).
 */
import { zipSync, strToU8 } from 'fflate';
import type { EstimateDetail } from './estimates.service.js';

type Cell = { v: string | number | null; f?: string; bold?: boolean } | string | number | null;

const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));
const colName = (i: number) => { let s = ''; i += 1; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };

function sheetXml(rows: Cell[][], widths: number[]): string {
  const body = rows.map((row, r) => {
    const cells = row.map((cell, c) => {
      if (cell == null || cell === '') return '';
      const ref = `${colName(c)}${r + 1}`;
      const obj = typeof cell === 'object' ? cell : { v: cell };
      const style = obj.bold ? ' s="1"' : '';
      if (obj.f) return `<c r="${ref}"${style}><f>${esc(obj.f)}</f></c>`;
      if (typeof obj.v === 'number' && Number.isFinite(obj.v)) return `<c r="${ref}"${style}><v>${obj.v}</v></c>`;
      return `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${esc(String(obj.v ?? ''))}</t></is></c>`;
    }).join('');
    return `<row r="${r + 1}">${cells}</row>`;
  }).join('');
  const cols = widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><cols>${cols}</cols><sheetData>${body}</sheetData></worksheet>`;
}

const GROUP_LABELS: Record<string, string> = {
  GOODS: 'Goods value (CIF)', TRA: 'Customs duties and taxes (TRA)', TPA: 'Port charges (TPA)', ICD: 'ICD charges',
  SHIPPING_LINE: 'Shipping line', AIRPORT: 'Airport and courier charges', TBS: 'TBS', AGENT: 'Agency, transport and disbursement fee', DEPOSIT: 'Refundable deposits',
};

export function estimateWorkbook(e: EstimateDetail): Buffer {
  const rows: Cell[][] = [];
  rows.push([{ v: `Landed cost estimate ${e.estimate_number}${e.version > 1 ? ` v${e.version}` : ''}`, bold: true }]);
  rows.push(['Client', e.client_name ?? '', '', 'Mode', e.mode]);
  rows.push(['Exchange rate (TZS per USD)', e.fx_rate, '', 'Source', e.fx_source ?? '']);
  rows.push([]);
  rows.push(['Section', 'Charge', 'Basis', 'Qty / base', 'Rate (USD per unit, or %)', 'Amount (USD)', 'Amount (TZS)', 'Confidence', 'Source'].map(v => ({ v, bold: true })));
  const fxRef = '$B$3';
  const sectionRows: Record<string, number[]> = {};
  let current = '';
  let sectionStart = 0;
  const totalRefs: Record<string, string> = {};

  const closeSection = () => {
    if (!current) return;
    const r = rows.length + 1;
    rows.push(['', { v: `Total ${GROUP_LABELS[current] ?? current}`, bold: true }, '', '', '', { v: null, f: `SUM(F${sectionStart}:F${r - 1})`, bold: true }, { v: null, f: `F${r}*${fxRef}`, bold: true }]);
    totalRefs[current] = `F${r}`;
  };

  for (const l of e.lines) {
    if (l.charge_group !== current) {
      closeSection();
      current = l.charge_group;
      rows.push([{ v: GROUP_LABELS[current] ?? current, bold: true }]);
      sectionStart = rows.length + 1;
    }
    const r = rows.length + 1;
    (sectionRows[current] ??= []).push(r);
    const pct = l.basis.includes('%') && !l.code.startsWith('FOB') && l.charge_group !== 'GOODS' && l.charge_group !== 'TRA';
    const qty = pct ? l.qty : (l.qty || 1);
    const unit = pct ? l.rate : (qty ? l.amount_usd / qty : l.amount_usd);
    const amountFormula = pct ? `D${r}*E${r}/100` : `D${r}*E${r}`;
    rows.push([
      GROUP_LABELS[l.charge_group] ?? l.charge_group, l.label, l.basis,
      Number(qty.toFixed(6)), Number(unit.toFixed(8)),
      { v: null, f: amountFormula }, { v: null, f: `F${r}*${fxRef}` },
      l.confidence, l.source ?? '',
    ]);
  }
  closeSection();
  rows.push([]);
  const t = (g: string) => totalRefs[g] ?? '0';
  const landedRow = rows.length + 1;
  rows.push(['', { v: 'TOTAL LANDED COST', bold: true }, '', '', '', { v: null, f: ['GOODS', 'TRA', 'TPA', 'ICD', 'SHIPPING_LINE', 'AIRPORT', 'TBS', 'AGENT'].map(t).join('+'), bold: true }, { v: null, f: `F${landedRow}*${fxRef}`, bold: true }]);
  rows.push(['', 'Paid to the clearing agent (landed cost − CIF)', '', '', '', { v: null, f: `F${landedRow}-${t('GOODS')}` }, { v: null, f: `F${landedRow + 1}*${fxRef}` }]);
  rows.push(['', 'Cash needed upfront (incl. refundable deposits)', '', '', '', { v: null, f: `F${landedRow}+${t('DEPOSIT')}` }, { v: null, f: `F${landedRow + 2}*${fxRef}` }]);

  const items: Cell[][] = [
    ['#', 'Description', 'HS code', 'Qty', 'Unit price (invoice currency)', 'Line value', 'Duty %', 'Duty rate status', 'Certificate of origin'].map(v => ({ v, bold: true })),
    ...e.items.map((i, k) => [k + 1, i.description, i.hs_code, i.qty, i.unit_price, { v: null, f: `D${k + 2}*E${k + 2}` }, i.duty_rate, i.duty_rate_status, i.origin_certificate ? 'Yes' : 'No'] as Cell[]),
  ];

  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Landed cost" sheetId="1" r:id="rId1"/><sheet name="Invoice lines" sheetId="2" r:id="rId2"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>'),
    'xl/_rels/workbook.xml.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>'),
    'xl/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf fontId="0"/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>'),
    'xl/worksheets/sheet1.xml': strToU8(sheetXml(rows, [30, 40, 46, 14, 18, 16, 18, 13, 50])),
    'xl/worksheets/sheet2.xml': strToU8(sheetXml(items, [5, 40, 14, 10, 18, 16, 9, 16, 18])),
  };
  return Buffer.from(zipSync(files, { level: 6 }));
}
