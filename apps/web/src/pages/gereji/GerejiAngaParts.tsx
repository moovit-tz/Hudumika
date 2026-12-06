import { useCallback, useEffect, useState } from 'react';
import { PageHeader } from '../../components/PageHeader.js';
import { SectionCard } from '../../components/SectionCard.js';
import { Badge } from '../../components/ui/badge.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Textarea } from '../../components/ui/textarea.js';
import { CheckboxRow } from '../../components/ui/list-item-row.js';
import { SearchToolbar } from '../../components/ui/filter-dropdown.js';
import { SectionLoading } from '../../components/ui/spinner.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogBody, DialogFooter } from '../../components/ui/dialog.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { showAlert } from '../../lib/alert.js';
import {
  GerejiDemoBanner,
  GerejiEmptyState,
  GerejiFilterPills,
  GerejiKpiGrid,
  LABEL,
  TD,
  TH,
} from './shared.js';
import { DEMO_ANGA_PARTS } from './demoData.js';

interface Part {
  id: string; pn: string; description: string | null; manufacturer: string | null; ata_chapter: string | null;
  rotable: boolean; hazmat_class: string | null; export_controlled: boolean; prohibited: boolean; certificate_required: boolean;
}

export function GerejiAngaParts() {
  const [rows, setRows] = useState<Part[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [q, setQ] = useState('');
  const [flagFilter, setFlagFilter] = useState('all');
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [pn, setPn] = useState('');
  const [description, setDescription] = useState('');
  const [manufacturer, setManufacturer] = useState('');
  const [ataChapter, setAtaChapter] = useState('');
  const [rotable, setRotable] = useState(false);
  const [exportControlled, setExportControlled] = useState(false);
  const [certificateRequired, setCertificateRequired] = useState(false);

  const reload = useCallback((query?: string) => {
    setLoading(true);
    apiFetch(`/v1/gereji/anga/parts${query ? `?q=${encodeURIComponent(query)}` : ''}`)
      .then((d) => {
        const live: Part[] = d.parts ?? [];
        if (live.length > 0 || query) {
          setIsDemo(false);
          setRows(live);
        } else {
          setIsDemo(true);
          setRows(DEMO_ANGA_PARTS);
        }
      })
      .catch(() => {
        setIsDemo(true);
        setRows(DEMO_ANGA_PARTS);
      })
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => { reload(); }, [reload]);

  function resetForm() { setPn(''); setDescription(''); setManufacturer(''); setAtaChapter(''); setRotable(false); setExportControlled(false); setCertificateRequired(false); }

  async function create() {
    if (!pn.trim()) { showAlert('Enter a part number.'); return; }
    setSaving(true);
    try {
      await apiFetch('/v1/gereji/anga/parts', {
        method: 'POST',
        body: JSON.stringify({
          pn: pn.trim(), description: description.trim() || undefined, manufacturer: manufacturer.trim() || undefined,
          ata_chapter: ataChapter.trim() || undefined, rotable, export_controlled: exportControlled, certificate_required: certificateRequired,
        }),
      });
      setOpen(false);
      resetForm();
      reload(q);
    } catch (e: any) { showAlert(e.message || 'Failed to create part.'); }
    finally { setSaving(false); }
  }

  const filtered = rows.filter((p) => {
    if (flagFilter === 'rotable' && !p.rotable) return false;
    if (flagFilter === 'cert' && !p.certificate_required) return false;
    if (flagFilter === 'export' && !p.export_controlled) return false;
    if (isDemo && q.trim()) {
      const hay = [p.pn, p.description, p.manufacturer, p.ata_chapter].filter(Boolean).join(' ').toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });

  const rotableCount = rows.filter((p) => p.rotable).length;
  const certCount = rows.filter((p) => p.certificate_required).length;
  const exportCount = rows.filter((p) => p.export_controlled).length;

  return (
    <div className="page-layout gereji-page">
      <PageHeader
        crumbs={['Gereji', 'ANGA PartsOS']}
        titlePlain="Parts"
        titleEm="catalogue"
        subtitle="Aviation spare parts master — ATA chapters, airworthiness certificate gates, rotables and export controls."
        actions={<Button onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Part</Button>}
      />

      <GerejiDemoBanner visible={isDemo} entityLabel="aviation catalogue parts" />

      <GerejiKpiGrid
        items={[
          { label: 'Catalogue PNs', value: rows.length, icon: 'package', tone: 'teal', sub: 'Normalised part numbers', delta: 'Master', deltaTone: 'neutral' },
          { label: 'Rotable Assemblies', value: rotableCount, icon: 'refresh', tone: 'blue', sub: 'Serial-tracked exchangeables', delta: `${rows.length - rotableCount} expendable`, deltaTone: 'neutral' },
          { label: 'Certificate-Gated', value: certCount, icon: 'shield', tone: 'green', sub: 'FAA 8130-3 / EASA Form 1', delta: 'Enforced', deltaTone: 'pos' },
          { label: 'Export-Controlled', value: exportCount, icon: 'alertTriangle', tone: 'gold', sub: 'Dual-use / EAR screened', delta: exportCount > 0 ? 'Compliance' : 'None', deltaTone: exportCount > 0 ? 'warn' : 'pos' },
        ]}
      />

      <div className="g-toolbar-row">
        <GerejiFilterPills
          value={flagFilter}
          onChange={setFlagFilter}
          options={[
            { value: 'all', label: 'All Parts', count: rows.length },
            { value: 'rotable', label: 'Rotables', count: rotableCount },
            { value: 'cert', label: 'Cert Required', count: certCount },
            { value: 'export', label: 'Export Controlled', count: exportCount },
          ]}
        />
        <div style={{ minWidth: 260, flex: '0 1 320px' }}>
          <SearchToolbar search={q} onSearch={(v) => { setQ(v); if (!isDemo) reload(v); }} placeholder="Search PN, description, ATA..." activeFilterCount={0} />
        </div>
      </div>

      {loading ? <SectionLoading /> : (
        <SectionCard>
          {filtered.length === 0 ? (
            <GerejiEmptyState
              icon="package"
              title="No matching catalogue parts"
              description="Add an aviation part number with manufacturer, ATA chapter and certification flags."
              action={<Button size="sm" onClick={() => setOpen(true)}><Icon name="plus" size={14} /> New Part</Button>}
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="g-table">
                <thead>
                  <tr>
                    {['Part Number', 'Description', 'Manufacturer', 'ATA', 'Compliance & Handling Flags'].map((h) => (
                      <th key={h} style={TH}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((p) => (
                    <tr key={p.id}>
                      <td style={TD}><span className="g-plate">{p.pn}</span></td>
                      <td style={{ ...TD, fontWeight: 500 }}>{p.description ?? '—'}</td>
                      <td style={{ ...TD, color: 'var(--ink3)' }}>{p.manufacturer ?? '—'}</td>
                      <td style={TD}>
                        {p.ata_chapter ? <Badge variant="gray"><span className="g-mono">ATA {p.ata_chapter}</span></Badge> : '—'}
                      </td>
                      <td style={TD}>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          {p.rotable && <Badge variant="brand">rotable</Badge>}
                          {p.certificate_required && <Badge variant="info">cert required</Badge>}
                          {p.export_controlled && <Badge variant="warning">export controlled</Badge>}
                          {p.hazmat_class && <Badge variant="error">{p.hazmat_class}</Badge>}
                          {p.prohibited && <Badge variant="error">prohibited</Badge>}
                          {!p.rotable && !p.certificate_required && !p.export_controlled && !p.hazmat_class && !p.prohibited && (
                            <span style={{ color: 'var(--ink3)', fontSize: 12 }}>Standard</span>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </SectionCard>
      )}

      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v) resetForm(); }}>
        <DialogContent size="md">
          <DialogHeader><DialogTitle>New aviation part</DialogTitle></DialogHeader>
          <DialogBody>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 120px', gap: 12 }}>
                <div>
                  <label style={LABEL}>Part Number (PN)</label>
                  <Input value={pn} onChange={(e) => setPn(e.target.value)} placeholder="e.g. 3041781-01" aria-label="Part Number" />
                </div>
                <div>
                  <label style={LABEL}>ATA Chapter</label>
                  <Input value={ataChapter} onChange={(e) => setAtaChapter(e.target.value)} placeholder="e.g. 73-20" aria-label="ATA Chapter" />
                </div>
              </div>
              <div>
                <label style={LABEL}>Manufacturer</label>
                <Input value={manufacturer} onChange={(e) => setManufacturer(e.target.value)} placeholder="e.g. Pratt & Whitney Canada" aria-label="Manufacturer" />
              </div>
              <div>
                <label style={LABEL}>Description</label>
                <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} aria-label="Description" />
              </div>
              <CheckboxRow checked={rotable} onCheckedChange={setRotable} title="Rotable assembly" description="Serialised repairable/exchangeable component" />
              <CheckboxRow checked={certificateRequired} onCheckedChange={setCertificateRequired} title="Certificate required" description="Blocks ALLOCATED → SOLD without valid airworthiness tag" />
              <CheckboxRow checked={exportControlled} onCheckedChange={setExportControlled} title="Export controlled" description="Requires end-user / dual-use screening" />
            </div>
          </DialogBody>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={create} disabled={saving}>{saving ? 'Saving...' : 'Create Part'}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
