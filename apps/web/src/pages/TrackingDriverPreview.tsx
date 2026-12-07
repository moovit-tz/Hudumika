import { useEffect, useState } from 'react';
import { Link, useParams } from '../lib/router.js';
import type { DriverItineraryView } from '@hudumika/types';
import { PageHeader } from '../components/PageHeader.js';
import { Banner } from '../components/ui/alert.js';
import { Badge } from '../components/ui/badge.js';
import { SectionLoading } from '../components/ui/spinner.js';
import { SectionCard } from '../components/SectionCard.js';
import { DriverItinerary } from '../components/DriverItinerary.js';
import { apiFetch } from '../lib/api.js';
import { fmtDateTime } from '../lib/facility-time.js';
import './tracking/ops.css';

interface Preview { published: boolean; view?: DriverItineraryView; driverOnRevision?: number | null; driverBehind?: boolean | null;
  links?: { id: string; revision: number; channel: string; send_status: string; send_error: string | null; provider_status: string | null; first_opened_at: string | null; last_opened_at: string | null; acknowledged_at: string | null; created_at: string }[] }

/** What the driver sees, rendered from the same published revision and model; read-only. */
export function TrackingDriverPreview() {
  const { tripId } = useParams<{ tripId: string }>();
  const [p, setP] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { apiFetch<Preview>(`/v1/tracking/dispatch/trips/${tripId}/driver-preview`).then(setP).catch(e => setError(e.message)); }, [tripId]);
  const tz = p?.view?.timezone ?? 'Africa/Dar_es_Salaam';
  return (
    <div>
      <PageHeader crumbs={['HuduFreight', 'Dispatch', 'Driver view']} titlePlain="Driver" titleEm="preview" subtitle="Exactly what the driver's link shows for the latest published revision. You cannot act or acknowledge from here." />
      {error && <Banner variant="error">{error}</Banner>}
      {!p && !error && <SectionLoading label="Loading…" />}
      {p && !p.published && <Banner variant="info">Nothing has been published to the driver for this trip yet. <Link to="/tracking/dispatch">Back to the board</Link></Banner>}
      {p?.view && <div className="ops-grid-2">
        <div><DriverItinerary view={p.view} /></div>
        <SectionCard title="What the system knows about delivery">
          {p.driverBehind && <Banner variant="warning">The driver last opened revision {p.driverOnRevision}; revision {p.view.latestRevision} is the latest.</Banner>}
          {(p.links ?? []).length === 0 ? <p className="ops-sub">No link has been sent for this trip.</p> : (
            <ul className="ops-list">{p.links!.map(l => (
              <li key={l.id}><span className="ops-stack"><strong>Revision {l.revision} · {fmtDateTime(l.created_at, tz)}</strong>
                <span className="ops-sub">{l.channel === 'none' ? `Not sent: ${l.send_error}` : l.send_status === 'failed' ? `SMS failed: ${l.send_error}` : `SMS ${l.send_status}${l.provider_status ? ` (provider: ${l.provider_status})` : ''}`}</span></span>
                <span className="ops-row">
                  <Badge variant={l.first_opened_at ? 'info' : 'gray'}>{l.first_opened_at ? `Opened ${fmtDateTime(l.first_opened_at, tz)}` : 'Not opened'}</Badge>
                  <Badge variant={l.acknowledged_at ? 'success' : 'gray'}>{l.acknowledged_at ? `Acknowledged ${fmtDateTime(l.acknowledged_at, tz)}` : 'Not acknowledged'}</Badge>
                </span></li>))}</ul>)}
          <p className="ops-sub">“Opened” and “acknowledged” are recorded only when the driver opens the link and presses the button. SMS delivery is shown only if the provider reports it.</p>
        </SectionCard>
      </div>}
    </div>
  );
}

export default TrackingDriverPreview;
