import { FormPage } from '../components/FormPage.js';
import { useFinanceDraft, clearFinanceDrafts, hasFinanceDraft } from '../hooks/useFinanceDraft.js';
import React, { useState, useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from '../lib/router.js';
import { apiFetch } from '../lib/api.js';
import { Icon } from '../components/Icon.js';
import { EntityPicker, PickerItem } from '../components/EntityPicker.js';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../components/ui/select.js';
import { Combobox } from '../components/ui/combobox.js';
import { DatePicker, parseDateOnly, toDateOnlyString } from '../components/ui/date-picker.js';
import { BackButton } from '../components/ui/BackButton.js';
import { PageHeader } from '../components/PageHeader.js';
import { Input } from '../components/ui/input.js';
import { Textarea } from '../components/ui/textarea.js';
import { Button } from '../components/ui/button.js';
import { ButtonSpinner } from '../components/ui/spinner.js';
import { Banner } from '../components/ui/alert.js';
import { Tip } from '../components/ui/tooltip.js';
import { useCurrency } from '../hooks/useCurrency.js';
import { useFinanceConfiguration } from '../hooks/useFinanceConfiguration.js';
import { useFinanceCapabilities } from '../hooks/useFinanceCapabilities.js';
import { cn } from '../lib/utils.js';
import { financeCatalogOptions, financeCatalogProfile, financeIndustryName, type FinanceIndustryKey } from '@hudumika/types';
import { isAppEnabled, useEnabledApps } from '../hooks/useEnabledApps.js';
import './FinanceExpenseNew.css';

const CATS: Record<string, string> = {
  PORT_CHARGES: 'Port Charges',
  CUSTOMS_DUTY: 'Customs Duty',
  FREIGHT: 'Freight',
  HANDLING: 'Handling',
  TRANSPORT: 'Transport',
  INSPECTION_FEE: 'Inspection Fee',
  AGENT_FEE: 'Agent Fee',
  MISCELLANEOUS: 'Miscellaneous',
};

interface ShipmentOpt {
  id: string;
  ref_number?: string;
  bl_number?: string | null;
  customer_name?: string;
}

interface CustomerOpt {
  id: string;
  name: string;
  email?: string;
  phone?: string;
}

export const FinanceExpenseNew: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const preselectedSupplierId = searchParams.get('supplier_id');

  const { currency, fmt } = useCurrency();
  const financeConfiguration = useFinanceConfiguration();
  const [industry, setIndustry] = useFinanceDraft<FinanceIndustryKey | ''>('expenseIndustry','');
  const [industryWork, setIndustryWork] = useFinanceDraft<PickerItem | null>('expenseIndustryWork',null);
  const industries = financeConfiguration.data?.industries ?? [];
  const expenseCategories = financeCatalogOptions(industry ? [industry] : industries).expenses;
  async function searchIndustryWork(search: string): Promise<PickerItem[]> {
    if (!industry) return [];
    const result = await apiFetch(`/v1/finance/industries?industry=${encodeURIComponent(industry)}&search=${encodeURIComponent(search)}&limit=25`);
    return (result.items ?? []).map((work: {id:string;reference:string;name:string})=>({id:work.id,label:`${work.reference} · ${work.name}`}));
  }
  const financeCapabilities = useFinanceCapabilities();
  const canUseBusinessLines = financeCapabilities.isEnabled('finance.accounting.advanced');

  const [shipments, setShipments] = useState<ShipmentOpt[]>([]);
  const [customers, setCustomers] = useState<CustomerOpt[]>([]);
  const [customCats, setCustomCats] = useState<{ id: string; name: string }[]>([]);

  const [name, setName] = useFinanceDraft('name','');
  const [amount, setAmount] = useFinanceDraft('amount','');
  const [date, setDate] = useFinanceDraft('date',new Date().toISOString().split('T')[0]);
  const [category, setCategory] = useFinanceDraft('category','__none__');
  const [shipmentId, setShipmentId] = useFinanceDraft('shipmentId','');
  const enabledApps = useEnabledApps();
  const hasShipments = enabledApps !== null && isAppEnabled('clearos', enabledApps);
  const showShipment = industries.includes('logistics') || !!shipmentId;
  const [clientId, setClientId] = useFinanceDraft('clientId','');
  const [supplierItem, setSupplierItem] = useFinanceDraft<PickerItem | null>('supplierItem',null);
  const [businessLineId, setBusinessLineId] = useFinanceDraft('businessLineId','');
  const [paymentMode, setPaymentMode] = useFinanceDraft('paymentMode','Bank Transfer');
  const [reference, setReference] = useFinanceDraft('reference','');
  const [note, setNote] = useFinanceDraft('note','');
  const [attachment, setAttachment] = useState<string | undefined>();
  const [isDragging, setIsDragging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!showShipment || !hasShipments) return;
    apiFetch('/v1/shipments')
      .then((res: any) => setShipments(res?.data ?? res ?? []))
      .catch(() => {});
  }, [showShipment, hasShipments]);

  useEffect(() => {
    apiFetch('/v1/customers')
      .then((res: any) => setCustomers(res?.data ?? res ?? []))
      .catch(() => {});

    apiFetch('/v1/settings')
      .then((res: any) => setCustomCats(res?.settings?.['expenses-categories']?.categories ?? []))
      .catch(() => {});

    if (preselectedSupplierId) {
      apiFetch(`/v1/suppliers/${preselectedSupplierId}`).then((s: any) => {
        if (s?.id) {
          setSupplierItem({
            id: s.id,
            label: s.name,
            sublabel: s.email || undefined,
            avatarUserId: s.id,
            avatarKind: 'suppliers',
            avatarType: 'company',
            avatarUrl: s.avatar_url || s.logo_url || undefined,
          });
        }
      }).catch(() => {});
    }
  }, [preselectedSupplierId]);

  function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    processFile(file);
  }

  function processFile(file: File) {
    if (!file.type.startsWith('image/') && file.type !== 'application/pdf') {
      setError('Please attach an image (PNG, JPG, WEBP) or a PDF.');
      return;
    }
    const reader = new FileReader();
    reader.onload = ev => {
      if (typeof ev.target?.result === 'string') {
        setAttachment(ev.target.result);
        setError('');
      }
    };
    reader.readAsDataURL(file);
  }

  function handleDragOver(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(true);
  }
  function handleDragLeave() { setIsDragging(false); }
  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) processFile(file);
  }

  async function searchSuppliers(q: string): Promise<PickerItem[]> {
    const res: any = await apiFetch(`/v1/suppliers${q.trim() ? `?search=${encodeURIComponent(q.trim())}` : ''}`);
    const list = Array.isArray(res) ? res : [];
    return list.slice(0, 25).map((s: any) => ({
      id: s.id,
      label: s.name,
      sublabel: s.email || undefined,
      avatarUserId: s.id,
      avatarKind: 'suppliers' as const,
      avatarType: 'company' as const,
      avatarUrl: s.avatar_url || s.logo_url || undefined,
    }));
  }

  async function createSupplier(supplierName: string): Promise<PickerItem> {
    const created = await apiFetch('/v1/suppliers', { method: 'POST', body: JSON.stringify({ name: supplierName }) });
    return { id: created.id, label: created.name };
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setError('Enter a name for this expense.'); return; }
    const numAmount = Number(amount);
    if (!numAmount || numAmount <= 0) { setError('Enter a valid amount.'); return; }
    const catValue = category === '__none__' ? 'MISCELLANEOUS' : category;

    setSaving(true);
    setError('');
    try {
      await apiFetch('/v1/finance/expenses', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          amount: numAmount,
          expense_date: date,
          category: catValue,
          industry_key: industry || undefined,
          industry_work_id: industryWork?.id || undefined,
          shipment_id: shipmentId || undefined,
          customer_id: clientId || undefined,
          supplier_id: supplierItem?.id || undefined,
          payment_mode: paymentMode,
          business_line_id: canUseBusinessLines && businessLineId ? businessLineId : undefined,
          reference: reference.trim() || undefined,
          note: note.trim() || undefined,
          is_revenue: false,
          attachment_data: attachment,
        }),
      });
      clearFinanceDrafts();navigate('/finance/expenses');
    } catch (err: any) {
      setError(err.message || 'Failed to save expense');
    } finally {
      setSaving(false);
    }
  }

  const numAmount = Number(amount) || 0;
  const selectedShipment = shipments.find(s => s.id === shipmentId);
  const categoryLabel = category === '__none__' ? 'Uncategorised' : (CATS[category] || customCats.find(c => c.name === category)?.name || category);

  return (
    <FormPage title="New expense" subtitle="Operational cost with optional job, client and supplier allocation." onCancel={()=>navigate('/finance/expenses')} actions={<><Button variant="outline" disabled={saving} onClick={()=>navigate('/finance/expenses')}>Cancel</Button><Button form="finance-expense-form" type="submit" disabled={saving}>{saving?'Saving…':'Save expense'}</Button></>}>
      {/* Hero Live Snapshot */}
      <div className="expense-hero-card">
        <div className="expense-hero-left">
          <span className="expense-hero-label">Total Expense Amount</span>
          <div className="expense-hero-val">
            <span>{fmt(numAmount)}</span>
            <span className="expense-hero-currency">{currency}</span>
          </div>
        </div>

        <div className="expense-hero-chips">
          <span className="expense-hero-chip teal">
            <Icon name="tag" size={12} />
            <span>{categoryLabel}</span>
          </span>
          <span className="expense-hero-chip">
            <Icon name="creditCard" size={12} />
            <span>{paymentMode}</span>
          </span>
          {selectedShipment && (
            <span className="expense-hero-chip">
              <Icon name="truck" size={12} />
              <span>Job: {selectedShipment.ref_number || selectedShipment.bl_number || 'Linked'}</span>
            </span>
          )}
          {supplierItem && (
            <span className="expense-hero-chip">
              <Icon name="user" size={12} />
              <span>Vendor: {supplierItem.label}</span>
            </span>
          )}
        </div>
      </div>

      {error && (
        <Banner variant="error" onDismiss={() => setError('')}>{error}</Banner>
      )}

      <form id="finance-expense-form" onSubmit={submit} className="expense-form">
        {/* ── What & how much ── */}
        <div className="expense-section-card">
          <div className="expense-section-header">
            <Icon name="receipt" size={15} className="expense-section-icon" />
            <h3 className="expense-section-title">Transaction</h3>
          </div>

          <div className="expense-form-grid">
            <div className="expense-field">
              <label className="expense-field-label">Description <span className="req">*</span></label>
              <Input
                required value={name} onChange={e => setName(e.target.value)}
                placeholder="e.g. Shop rent, electricity, forklift hire" aria-label="Description" />
            </div>
            <div className="expense-field">
              <label className="expense-field-label">Amount ({currency}) <span className="req">*</span></label>
              <div className="expense-amount-wrap">
                <span className="expense-amount-badge">{currency}</span>
                <Input
                  type="number" min="0.01" step="0.01" required
                  value={amount} onChange={e => setAmount(e.target.value)}
                  placeholder="0.00"
                  className="expense-amount-input"
                />
              </div>
            </div>
          </div>

          <div className="expense-form-grid">
            <div className="expense-field">
              <label className="expense-field-label">Date <span className="req">*</span></label>
              <DatePicker date={parseDateOnly(date)} onChange={d => setDate(toDateOnlyString(d))} aria-label="Date" />
            </div>
            <div className="expense-field">
              <label className="expense-field-label">Category</label>
              <Select value={category} onValueChange={setCategory}>
                <SelectTrigger aria-label="Category"><SelectValue placeholder="Select category" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="__none__">Uncategorised</SelectItem>
                  {[...new Set([...expenseCategories,...(category !== '__none__' ? [category] : [])])].map(k => (
                    <SelectItem key={k} value={k}>{CATS[k] ?? k}</SelectItem>
                  ))}
                  {customCats.filter(c => !expenseCategories.includes(c.name) && c.name !== category).map(c => (
                    <SelectItem key={`custom-${c.id}`} value={c.name}>{c.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>

        {/* ── Link to job / client / vendor ── */}
        <div className="expense-section-card">
          <div className="expense-section-header">
            <Icon name="link" size={15} className="expense-section-icon" />
            <h3 className="expense-section-title">Allocation</h3>
          </div>

          <div className="expense-form-grid">
            <div className="expense-field"><label className="expense-field-label">Industry</label><Select value={industry || '__shared__'} onValueChange={value=>{setIndustry(value === '__shared__' ? '' : value as FinanceIndustryKey);setIndustryWork(null);setCategory('__none__');}}><SelectTrigger aria-label="Expense industry"><SelectValue/></SelectTrigger><SelectContent><SelectItem value="__shared__">Shared company overhead</SelectItem>{industries.map(key=><SelectItem key={key} value={key}>{financeIndustryName(key)}</SelectItem>)}</SelectContent></Select></div>
            {industry && <div className="expense-field"><EntityPicker label="Project / engagement / industry work" value={industryWork} search={searchIndustryWork} onChange={setIndustryWork} placeholder="Search industry work…"/><p className="mt-2 text-xs text-muted-foreground">{financeCatalogProfile(industry).billingHint}</p></div>}
            {showShipment && <div className="expense-field">
              <label className="expense-field-label">Shipment (Job)</label>
              <Combobox
                options={[
                  { value: '', label: 'None' },
                  ...shipments.map(s => ({
                    value: s.id,
                    label: s.ref_number || (s.bl_number ? `BL: ${s.bl_number}` : s.customer_name || 'Shipment'),
                    sublabel: [s.bl_number && s.ref_number ? `BL: ${s.bl_number}` : null, s.customer_name].filter(Boolean).join(' · ') || undefined,
                  })),
                ]}
                value={shipmentId} onChange={setShipmentId}
                placeholder="None" searchPlaceholder="Search jobs…"
              />
            </div>}
            <div className="expense-field">
              <label className="expense-field-label">Client</label>
              <Combobox
                options={[
                  { value: '', label: 'None' },
                  ...customers.map(c => ({ value: c.id, label: c.name, sublabel: c.email || c.phone || undefined })),
                ]}
                value={clientId} onChange={setClientId}
                placeholder="None" searchPlaceholder="Search clients…" aria-label="Client" />
            </div>
          </div>

          <div className={cn("expense-form-grid", !canUseBusinessLines && "expense-form-grid--single")}>
            <div className="expense-field">
              <EntityPicker
                label="Supplier / Vendor"
                value={supplierItem} onChange={setSupplierItem}
                search={searchSuppliers} onCreate={createSupplier}
                createLabel={(q) => `Add "${q}" as new supplier`}
                placeholder="Search suppliers…"
              />
            </div>
            {canUseBusinessLines && (
              <div className="expense-field">
                <label className="expense-field-label">Business Line</label>
                <Combobox
                  options={(financeConfiguration.data?.businessLines ?? [])
                    .filter(line => line.active)
                    .map(line => ({ value: line.id, label: line.name, sublabel: line.code }))}
                  value={businessLineId} onChange={setBusinessLineId}
                  placeholder="None" searchPlaceholder="Search…" aria-label="Business Line" />
              </div>
            )}
          </div>
        </div>

        {/* ── Payment & evidence ── */}
        <div className="expense-section-card">
          <div className="expense-section-header">
            <Icon name="creditCard" size={15} className="expense-section-icon" />
            <h3 className="expense-section-title">Payment & receipt</h3>
          </div>

          <div className="expense-form-grid">
            <div className="expense-field">
              <label className="expense-field-label">Payment method</label>
              <Select value={paymentMode} onValueChange={setPaymentMode}>
                <SelectTrigger aria-label="Payment method"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {['Bank Transfer', 'Cash', 'Mobile Money', 'Cheque', 'Credit Card'].map(m => (
                    <SelectItem key={m} value={m}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="expense-field">
              <label className="expense-field-label">Reference #</label>
              <Input
                value={reference} onChange={e => setReference(e.target.value)}
                placeholder="Receipt, cheque, or transfer ref"
              />
            </div>
          </div>

          <div className="expense-field">
            <label className="expense-field-label">Receipt / voucher</label>
            {attachment ? (
              <div className="expense-attachment-card">
                <img src={attachment} alt="Receipt" className="expense-attachment-thumb" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--teal)', display: 'flex', alignItems: 'center', gap: 5 }}>
                    <Icon name="check" size={13} />
                    Receipt attached
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <label style={{ cursor: 'pointer' }}>
                    <Button type="button" variant="outline" size="sm" asChild><span>Replace</span></Button>
                    <input type="file" accept="image/*,.pdf" style={{ display: 'none' }} onChange={handleFileChange} />
                  </label>
                  <Tip label="Remove receipt">
                    <Button type="button" variant="ghost" size="icon" iconOnly aria-label="Remove receipt" onClick={() => setAttachment(undefined)}>
                      <Icon name="trash" size={14} />
                    </Button>
                  </Tip>
                </div>
              </div>
            ) : (
              <label
                onDragOver={handleDragOver} onDragLeave={handleDragLeave} onDrop={handleDrop}
                className={cn("expense-dropzone", isDragging && "expense-dropzone--active")}
              >
                <div className="expense-dropzone-icon"><Icon name="upload" size={16} /></div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)' }}>
                  Click or drag to attach a receipt
                </div>
                <div style={{ fontSize: 11, color: 'var(--ink3)' }}>PNG, JPG, WEBP or PDF</div>
                <input type="file" accept="image/*,.pdf" style={{ display: 'none' }} onChange={handleFileChange} />
              </label>
            )}
          </div>

          <div className="expense-field">
            <label className="expense-field-label">Notes</label>
            <Textarea
              rows={2} value={note} onChange={e => setNote(e.target.value)}
              placeholder="Optional context — container number, approval reference, etc." aria-label="Notes" />
          </div>
        </div>

      </form>
    </FormPage>
  );
};
