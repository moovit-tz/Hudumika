import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from '../../lib/router.js';
import type { ZentraAuditEvent } from '@hudumika/types';
import { PageHeader } from '../../components/PageHeader.js';
import { PersonAvatar } from '../../components/PersonAvatar.js';
import { Card } from '../../components/ui/card.js';
import { Spinner } from '../../components/ui/spinner.js';
import { apiFetch } from '../../lib/api.js';

export function ZentraActivityDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [activeEvent, setEvent] = useState<ZentraAuditEvent | null>(null);
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setEvent(null);
    setError('');
    apiFetch<ZentraAuditEvent>(`/v1/zentra/activity/event/${encodeURIComponent(id!)}`, { signal: controller.signal })
      .then(event => { if (!controller.signal.aborted) setEvent(event); })
      .catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [id]);

  async function copyToClipboard(value: string, key: string) {
    await navigator.clipboard.writeText(value);
    setCopiedId(key);
  }

  return (
    <div className="zentra-overview-wrap space-y-5">
      <PageHeader crumbs={[{ label: 'Zentra', to: '/zentra' }, { label: 'Audit Activity', to: '/zentra/activity' }, 'Event details']}
        titlePlain="Activity" titleEm="details" subtitle={activeEvent?.event_name} />
      {error ? <p role="alert">{error}</p> : !activeEvent ? <Spinner /> : (
        <Card className="space-y-5 p-5">
          <p>{activeEvent.app_id} · {activeEvent.outcome} · {new Date(activeEvent.created_at).toLocaleString()}</p>
          {/* Event Hashes & Identifiers */}
          <div className="space-y-3.5 text-xs">
            <div>
              <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Event record ID
              </div>
              <div className="mt-1 flex items-center justify-between rounded-lg border border-border bg-muted/40 p-2 font-mono text-[11px]">
                <span>{activeEvent.id}</span>
                <button
                  type="button"
                  onClick={() => copyToClipboard(activeEvent.id, 'event_id')}
                  className="text-xs text-teal-600 hover:underline font-semibold"
                >
                  {copiedId === 'event_id' ? 'Copied!' : 'Copy'}
                </button>
              </div>
            </div>

            {activeEvent.correlation_id && (
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                    Correlation / Trace ID
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate('/zentra/activity?correlation_id=' + encodeURIComponent(activeEvent.correlation_id!))}
                    className="text-[10.5px] text-teal-600 hover:underline font-semibold"
                  >
                    Filter by this correlation ID →
                  </button>
                </div>
                <div className="mt-1 flex items-center justify-between rounded-lg border border-border bg-muted/40 p-2 font-mono text-[11px]">
                  <span>{activeEvent.correlation_id}</span>
                  <button
                    type="button"
                    onClick={() => copyToClipboard(activeEvent.correlation_id!, 'corr_id')}
                    className="text-xs text-teal-600 hover:underline font-semibold"
                  >
                    {copiedId === 'corr_id' ? 'Copied!' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            {/* Actor Dossier */}
            <div className="rounded-xl border border-border bg-muted/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Actor Identity &amp; Origin
                </span>
                <button
                  type="button"
                  onClick={() => navigate('/zentra/activity?actor_id=' + encodeURIComponent(activeEvent.actor_id))}
                  className="text-[10.5px] text-teal-600 hover:underline font-semibold"
                >
                  Filter by actor →
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <span className="text-[10.5px] text-muted-foreground">Name:</span>
                  <div className="mt-1 flex items-center gap-2">
                    <PersonAvatar userId={activeEvent.actor_id} name={activeEvent.actor_name || activeEvent.actor_id || 'System'} size={26} />
                    <div>
                      <div className="font-semibold text-foreground">
                        {activeEvent.actor_name || 'System Actor'}
                      </div>
                      <div className="font-mono text-[10px] text-muted-foreground">
                        {activeEvent.actor_id}
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <span className="text-[10.5px] text-muted-foreground">Role &amp; IP:</span>
                  <div className="font-semibold text-foreground font-mono">
                    {activeEvent.actor_role || 'SERVICE'}
                  </div>
                  <div className="font-mono text-[10px] text-muted-foreground">
                    IP: {activeEvent.actor_ip || 'Internal Socket'}
                  </div>
                </div>
              </div>
            </div>

            {/* Target Resource & Action */}
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-border bg-muted/30 p-3.5">
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Target Resource
                </span>
                <div className="font-mono font-semibold text-foreground mt-0.5">
                  {activeEvent.resource_type}
                </div>
                <div className="font-mono text-[10px] text-muted-foreground truncate">
                  ID: {activeEvent.resource_id}
                </div>
              </div>

              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Action Executed
                </span>
                <div className="font-mono font-semibold text-foreground mt-0.5">
                  {activeEvent.action}
                </div>
                <div className="text-[10px] text-muted-foreground font-mono">
                  Schema: v{activeEvent.schema_version}
                </div>
              </div>
            </div>

            {/* Safe Change Summary */}
            {activeEvent.safe_summary && (
              <div>
                <div className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Safe Change Summary
                </div>
                <div className="mt-1 rounded-lg border border-border bg-muted/20 p-3 text-foreground leading-relaxed text-xs">
                  {activeEvent.safe_summary}
                </div>
              </div>
            )}

            {/* Raw JSON viewer */}
            <div>
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Sanitized Payload Metadata
                </span>
                <button
                  type="button"
                  onClick={() =>
                    copyToClipboard(
                      JSON.stringify(activeEvent.safe_metadata, null, 2),
                      'meta_json'
                    )
                  }
                  className="text-xs text-teal-600 hover:underline font-semibold"
                >
                  {copiedId === 'meta_json' ? 'Copied!' : 'Copy JSON'}
                </button>
              </div>
              <pre className="mt-1.5 max-h-48 overflow-y-auto rounded-lg border border-border bg-muted/60 p-3 font-mono text-[10.5px] text-foreground leading-relaxed">
                {JSON.stringify(activeEvent.safe_metadata || {}, null, 2)}
              </pre>
            </div>
          </div>

          <Link className="font-semibold underline" to={`/zentra/cases/new?evidence_id=${activeEvent.id}`}>Open investigation case</Link>
        </Card>
      )}
    </div>
  );
}
