import sharp from 'sharp';
import { readFile } from 'node:fs/promises';
import { dbPlatform } from '../db/client.js';
import { documentLogo, documentTemplate, type DocumentKind, type DocumentTemplateId } from '@hudumika/types';
import { parseTenantLogoUrl, readTenantLogo } from '../lib/tenant-logos.js';
export interface DocumentBranding { layout: DocumentTemplateId; accent: string; logo: Buffer | null; fonts?: { regular: Buffer; bold: Buffer } }
let fontAssets: Promise<{ regular: Buffer; bold: Buffer }> | undefined;
export async function documentFonts(font: string) {
  if (font !== 'atlassian-sans') return undefined;
  fontAssets ??= Promise.all([
    readFile(new URL('../assets/fonts/AtlassianSans-Regular.ttf', import.meta.url)),
    readFile(new URL('../assets/fonts/AtlassianSans-Bold.ttf', import.meta.url)),
  ]).then(([regular, bold]) => ({ regular, bold }));
  return fontAssets;
}
async function platformDocumentFont(): Promise<string> {
  // Read only the public design-token sentinel, never another tenant's settings.
  const row = await dbPlatform.selectFrom('tenant_settings').select('settings')
    .where('tenant_id', '=', '00000000-0000-0000-0000-000000000000').executeTakeFirst();
  const settings = typeof row?.settings === 'string' ? JSON.parse(row.settings) : row?.settings;
  return settings?.['design-tokens']?.typography?.font ?? 'atlassian-sans';
}
/** Only embedded uploads are decoded: a document render must never fetch tenant-supplied URLs. */
export async function documentBranding(settings: any, kind: DocumentKind): Promise<DocumentBranding> {
  const layout = documentTemplate(settings ?? {}, kind);
  const source = documentLogo(settings?.company ?? {}, layout);
  let logo: Buffer | null = null;
  let bytes: Buffer | null = null;
  const match = source?.match(/^data:image\/(png|jpeg|jpg|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/);
  if (match && match[2].length <= 3 * 1024 * 1024) bytes = Buffer.from(match[2], 'base64');
  // A logo moved into tenant_logo_assets (migration 938): our own stored
  // bytes, read by key — still never a fetch of a tenant-supplied URL.
  const own = parseTenantLogoUrl(source);
  if (!bytes && own) bytes = (await readTenantLogo(own.tenantId, own.slot))?.data ?? null;
  if (bytes) {
    try {
      logo = await sharp(bytes, { limitInputPixels: 16_000_000 })
        .resize({ width: 320, height: 240, fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    } catch { /* An unsupported image leaves the company name as the document identity. */ }
  }
  const accent = /^#[0-9a-f]{6}$/i.test(settings?.branding?.accentColor ?? '') ? settings.branding.accentColor : '#1257c6';
  return { layout, accent, logo, fonts: await documentFonts(await platformDocumentFont()) };
}
// Dedicated aliases avoid PDFKit's pre-cached default Helvetica overriding an embedded face.
export function applyDocumentFonts(doc: PDFKit.PDFDocument, brand?: DocumentBranding) {
  doc.registerFont('Document-Regular', brand?.fonts?.regular ?? 'Helvetica');
  doc.registerFont('Document-Bold', brand?.fonts?.bold ?? 'Helvetica-Bold');
}
export function drawDocumentHeader(doc: PDFKit.PDFDocument, brand: DocumentBranding, company: {name: string; address: string}, title: string, number: string, x: number, y: number, width: number): number {
  applyDocumentFonts(doc, brand);
  const compact = brand.layout === 'compact';
  const companyWidth = width * .55;
  const inset = compact ? 12 : 0;
  const logoWidth = brand.layout === 'modern' ? 64 : 48;
  const nameX = x + inset + (brand.logo ? logoWidth + 12 : 0);
  const textWidth = companyWidth - (nameX - x) - 12;
  const companyHeight = doc.font('Document-Bold').fontSize(14).heightOfString(company.name, {width: textWidth}) +
    doc.font('Document-Regular').fontSize(8.5).heightOfString(company.address || '', {width: textWidth}) + 12;
  const height = Math.max(72, companyHeight + inset * 2);
  if (compact) doc.roundedRect(x, y, companyWidth, height, 8).fill('#161a1e');
  if (brand.logo) doc.image(brand.logo, x + inset, y + inset, { fit: [logoWidth, 56] });
  doc.font('Document-Bold').fontSize(14).fillColor(compact ? '#ffffff' : '#0b1220').text(company.name, nameX, y + inset, {width: textWidth});
  doc.font('Document-Regular').fontSize(8.5).fillColor(compact ? '#dfe3e8' : '#5b6472').text(company.address, nameX, doc.y + 4, {width: textWidth});
  const metaX = x + companyWidth + 16;
  const signature = brand.layout === 'signature';
  const heading = signature ? title.charAt(0) + title.slice(1).toLowerCase() : title;
  doc.font('Document-Bold').fontSize(signature ? 28 : 18).fillColor(signature ? '#0b1220' : brand.accent).text(heading, metaX, y, {width: width - companyWidth - 16, align: 'right'});
  doc.font(signature ? 'Document-Bold' : 'Document-Regular').fontSize(9).fillColor('#5b6472').text(signature ? `#${number}` : number, metaX, doc.y + 4, {width: width - companyWidth - 16, align: 'right'});
  const bottom = Math.max(y + height, doc.y) + (brand.layout === 'modern' ? 24 : 12);
  if (!signature) return bottom;
  // The Signature layout closes its header with a heavy ink rule instead of the thin divider.
  doc.moveTo(x, bottom + 4).lineTo(x + width, bottom + 4).strokeColor('#0b1220').lineWidth(2).stroke();
  return bottom + 18;
}

export function drawDocumentPageNumbers(doc: PDFKit.PDFDocument, number: string) {
  const range=doc.bufferedPageRange();
  for(let page=range.start;page<range.start+range.count;page++){
    doc.switchToPage(page);
    const bottom=doc.page.margins.bottom;
    // Footer text lies below the content margin and must not create a new page.
    doc.page.margins.bottom=0;
    doc.font('Document-Regular').fontSize(7).fillColor('#5b6472').text(`${number}  |  Page ${page-range.start+1} of ${range.count}`,40,doc.page.height-25,{width:doc.page.width-80,align:'right',lineBreak:false});
    doc.page.margins.bottom=bottom;
  }
}

export function documentCompanyIdentity(company: {name?:string;address?:string;city?:string;country?:string;email?:string;phone?:string;taxId?:string;tax_id?:string}, fallback: string) {
 return {name:company.name || fallback,address:[company.address,[company.city,company.country].filter(Boolean).join(', '),company.email,company.phone,(company.taxId || company.tax_id)?`Tax ID: ${company.taxId || company.tax_id}`:''].filter(Boolean).join(' · ')};
}

export interface DocumentBankDetails { bankName?: string; accountName?: string; accountNo?: string; branch?: string; swiftCode?: string; instructions?: string }
/** The tenant's own Bank Transfer details (Settings > Finance > Payment gateways), read from whichever save path wrote them. */
export function documentBankDetails(settings: any): DocumentBankDetails | null {
  const raw = settings?.['gw-bank'] ?? settings?.['payment-gateways']?.['gw-bank'];
  if (!raw || typeof raw !== 'object') return null;
  const pick = (key: string) => typeof raw[key] === 'string' && raw[key].trim() ? raw[key].trim() as string : undefined;
  const details = { bankName: pick('bankName'), accountName: pick('accountName'), accountNo: pick('accountNo'), branch: pick('branch'), swiftCode: pick('swiftCode'), instructions: pick('instructions') };
  return Object.values(details).some(Boolean) ? details : null;
}
