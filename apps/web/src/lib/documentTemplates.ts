import { useEffect, useState } from 'react';
import { apiFetch } from './api.js';
import { documentTemplate, type DocumentKind, type DocumentTemplateId } from '@hudumika/types';
export { DOCUMENT_KINDS, DOCUMENT_TEMPLATES, templateId, documentLogo } from '@hudumika/types';
export type { DocumentKind, DocumentTemplateId } from '@hudumika/types';

/* One settings read shared by every document on the page (an invoice list can
   mount several), refreshed whenever a template choice is saved. */
let settingsRequest: Promise<Record<string, any>> | null = null;
function loadSettings(fresh = false): Promise<Record<string, any>> {
  if (fresh || !settingsRequest) {
    settingsRequest = apiFetch('/v1/settings').then(r => r.settings ?? {}).catch(() => { settingsRequest = null; return {}; });
  }
  return settingsRequest;
}
const UPDATED = 'hudumika-document-template-updated';

export function useDocumentTemplate(kind: DocumentKind) {
  const [selection, setSelection] = useState<{kind: DocumentKind; id: DocumentTemplateId}>({kind, id: kind === 'invoice' ? 'modern' : 'classic'});
  useEffect(() => {
    let active = true;
    const apply = (settings: Record<string, any>) => { if (active) setSelection({kind, id: documentTemplate(settings, kind)}); };
    const refresh = () => { void loadSettings(true).then(apply); };
    void loadSettings().then(apply); window.addEventListener(UPDATED, refresh);
    return () => { active = false; window.removeEventListener(UPDATED, refresh); };
  }, [kind]);
  return selection.kind === kind ? selection.id : kind === 'invoice' ? 'modern' : 'classic';
}
export function useInvoiceTemplate() { return useDocumentTemplate('invoice'); }

export interface DocumentBankDetails { bankName?: string; accountName?: string; accountNo?: string; branch?: string; swiftCode?: string; instructions?: string }
/** The tenant's Bank Transfer details from Settings > Finance > Payment gateways — null when none are saved. */
export function documentBankDetails(settings: Record<string, any>): DocumentBankDetails | null {
  const raw = settings?.['gw-bank'] ?? settings?.['payment-gateways']?.['gw-bank'];
  if (!raw || typeof raw !== 'object') return null;
  const pick = (key: string) => typeof raw[key] === 'string' && raw[key].trim() ? raw[key].trim() as string : undefined;
  const details = { bankName: pick('bankName'), accountName: pick('accountName'), accountNo: pick('accountNo'), branch: pick('branch'), swiftCode: pick('swiftCode'), instructions: pick('instructions') };
  return Object.values(details).some(Boolean) ? details : null;
}
export function useDocumentBankDetails(): DocumentBankDetails | null {
  const [bank, setBank] = useState<DocumentBankDetails | null>(null);
  useEffect(() => {
    let active = true;
    const apply = (settings: Record<string, any>) => { if (active) setBank(documentBankDetails(settings)); };
    void loadSettings().then(apply);
    const refresh = () => { void loadSettings(true).then(apply); };
    window.addEventListener(UPDATED, refresh);
    return () => { active = false; window.removeEventListener(UPDATED, refresh); };
  }, []);
  return bank;
}
