import React, { useState, useMemo, useRef } from 'react';
import { Link } from '../../lib/router.js';
import { PageHeader } from '../../components/PageHeader.js';
import { Button } from '../../components/ui/button.js';
import { Input } from '../../components/ui/input.js';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../../components/ui/dialog.js';
import { PersonAvatar, CompanyAvatar } from '../../components/PersonAvatar.js';
import { Icon } from '../../components/Icon.js';
import { apiFetch } from '../../lib/api.js';
import { LoadState, fmtDate, fmtRel, hasPerm, useStaff, useStaffData } from './console-shared.js';
import { DataTable, Empty, KpiGrid, KPICard, Notice, Panel, Pill, TD, TR, appName } from './console-ui.js';

interface RevokeTarget {
  type: 'access' | 'device';
  id: string;
  title: string;
  subtitle?: string;
}

export function ConsoleSecurity() {
  const { me } = useStaff();
  const { data, loading, error, reload } = useStaffData<any>('/v1/staff/security');

  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [revokeModal, setRevokeModal] = useState<RevokeTarget | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revoking, setRevoking] = useState(false);

  // Section Jump
  const accessRef = useRef<HTMLDivElement>(null);
  const mfaRef = useRef<HTMLDivElement>(null);
  const devicesRef = useRef<HTMLDivElement>(null);
  const eventsRef = useRef<HTMLDivElement>(null);

  // Local filter states
  const [accessSearch, setAccessSearch] = useState('');
  const [accessFilter, setAccessFilter] = useState<'all' | 'active' | 'ended'>('active');

  const [mfaSearch, setMfaSearch] = useState('');
  const [mfaFilter, setMfaFilter] = useState<'all' | 'unprotected' | 'enrolled'>('all');

  const [deviceSearch, setDeviceSearch] = useState('');

  const [eventSearch, setEventSearch] = useState('');
  const [eventFilter, setEventFilter] = useState<'all' | 'login' | 'totp' | 'fail'>('all');

  // Computed data
  const staffMfa: any[] = data?.staffMfa ?? [];
  const staffSessions: any[] = data?.staffSessions ?? [];
  const accessSessions: any[] = data?.accessSessions ?? [];
  const authEvents: any[] = data?.authEvents ?? [];

  const mfaOn = staffMfa.filter((s: any) => s.mfa).length;
  const mfaTotal = staffMfa.length;
  const mfaPct = mfaTotal > 0 ? Math.round((mfaOn / mfaTotal) * 100) : 100;
  const missingMfaCount = mfaTotal - mfaOn;

  const activeSessions = accessSessions.filter((s: any) => s.status === 'active' || s.status === 'pending_approval');

  // Filtered customer access sessions
  const filteredAccessSessions = useMemo(() => {
    const q = accessSearch.trim().toLowerCase();
    return accessSessions.filter((s: any) => {
      const isLive = s.status === 'active' || s.status === 'pending_approval';
      if (accessFilter === 'active' && !isLive) return false;
      if (accessFilter === 'ended' && isLive) return false;

      if (q) {
        const matchesStaff = String(s.staff_name ?? '').toLowerCase().includes(q);
        const matchesCustomer = String(s.customer_name ?? '').toLowerCase().includes(q);
        const matchesPurpose = String(s.purpose ?? '').toLowerCase().includes(q);
        const matchesApp = s.app_id ? appName(s.app_id).toLowerCase().includes(q) : false;
        if (!matchesStaff && !matchesCustomer && !matchesPurpose && !matchesApp) return false;
      }
      return true;
    });
  }, [accessSessions, accessFilter, accessSearch]);

  // Filtered MFA staff roster
  const filteredMfa = useMemo(() => {
    const q = mfaSearch.trim().toLowerCase();
    return staffMfa.filter((s: any) => {
      if (mfaFilter === 'unprotected' && s.mfa) return false;
      if (mfaFilter === 'enrolled' && !s.mfa) return false;
      if (q && !String(s.name ?? '').toLowerCase().includes(q)) return false;
      return true;
    });
  }, [staffMfa, mfaFilter, mfaSearch]);

  // Filtered staff device sessions
  const filteredSessions = useMemo(() => {
    const q = deviceSearch.trim().toLowerCase();
    return staffSessions.filter((d: any) => {
      if (q) {
        const matchesName = String(d.name ?? '').toLowerCase().includes(q);
        const matchesDevice = String(d.device_label ?? '').toLowerCase().includes(q);
        if (!matchesName && !matchesDevice) return false;
      }
      return true;
    });
  }, [staffSessions, deviceSearch]);

  // Filtered auth events
  const filteredEvents = useMemo(() => {
    const q = eventSearch.trim().toLowerCase();
    return authEvents.filter((e: any) => {
      const type = String(e.event_type ?? '').toLowerCase();
      if (eventFilter === 'login' && !type.includes('login') && !type.includes('sign_in')) return false;
      if (eventFilter === 'totp' && !type.includes('totp') && !type.includes('mfa')) return false;
      if (eventFilter === 'fail' && !type.includes('fail') && !type.includes('denied')) return false;

      if (q) {
        const matchesType = type.includes(q);
        const matchesUser = String(e.user_name ?? '').toLowerCase().includes(q);
        if (!matchesType && !matchesUser) return false;
      }
      return true;
    });
  }, [authEvents, eventFilter, eventSearch]);

  const handleRevokeSubmit = async () => {
    if (!revokeModal || revoking) return;
    setRevoking(true);
    setMsg(null);
    try {
      const reason = revokeReason.trim() || 'Revoked by security administrator';
      if (revokeModal.type === 'access') {
        await apiFetch(`/v1/staff/access-sessions/${revokeModal.id}/revoke`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        setMsg({ ok: true, text: `Access delegation for "${revokeModal.title}" revoked.` });
      } else {
        await apiFetch(`/v1/staff/security/sessions/${revokeModal.id}/revoke`, {
          method: 'POST',
          body: JSON.stringify({ reason }),
        });
        setMsg({ ok: true, text: `Device session for "${revokeModal.title}" revoked.` });
      }
      setRevokeModal(null);
      setRevokeReason('');
      reload();
    } catch (e: any) {
      setMsg({ ok: false, text: e?.message ?? 'Could not revoke session.' });
    } finally {
      setRevoking(false);
    }
  };

  const scrollTo = (ref: React.RefObject<HTMLDivElement | null>) => {
    ref.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="console-page">
      <PageHeader
        crumbs={['Console', 'Security']}
        titlePlain="Security &"
        titleEm="access"
        subtitle="Unified oversight of customer access delegations, staff 2FA enforcement, device sessions, and authentication events."
        actions={
          <div className="console-row" style={{ alignItems: 'center', gap: 8 }}>
            {missingMfaCount > 0 ? (
              <span className="console-sec-posture-pill is-danger">
                <Icon name="alertTriangle" size={13} />
                <span>{missingMfaCount} Staff Missing 2FA</span>
              </span>
            ) : activeSessions.length > 0 ? (
              <span className="console-sec-posture-pill is-warning">
                <Icon name="eye" size={13} />
                <span>{activeSessions.length} Active Delegation{activeSessions.length > 1 ? 's' : ''}</span>
              </span>
            ) : (
              <span className="console-sec-posture-pill is-good">
                <Icon name="checkCircle" size={13} />
                <span>Security Posture Normal</span>
              </span>
            )}

            <Button variant="outline" size="sm" onClick={() => reload()} disabled={loading} aria-label="Refresh telemetry">
              <Icon name="refresh" size={13} className={loading ? 'animate-spin' : ''} />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      <Notice msg={msg} />

      <LoadState loading={loading} error={error} onRetry={reload}>
        {data && (
          <div className="console-stack" style={{ gap: 24 }}>
            {/* 1. 4 KPI Cards Distributed Evenly */}
            <KpiGrid>
              <div onClick={() => scrollTo(mfaRef)} style={{ cursor: 'pointer' }}>
                <KPICard
                  title="2FA Compliance"
                  value={`${mfaOn} / ${mfaTotal}`}
                  icon="shield"
                  color={mfaOn === mfaTotal ? 'var(--green)' : 'var(--gold)'}
                  hint={`${mfaPct}% staff enrolled · ${missingMfaCount} unprotected`}
                />
              </div>
              <div onClick={() => scrollTo(accessRef)} style={{ cursor: 'pointer' }}>
                <KPICard
                  title="Customer Delegations"
                  value={String(activeSessions.length)}
                  icon="eye"
                  color={activeSessions.length > 0 ? 'var(--gold)' : 'var(--green)'}
                  hint={activeSessions.length > 0 ? 'Live delegations into customer tenants' : 'No open delegations'}
                />
              </div>
              <div onClick={() => scrollTo(devicesRef)} style={{ cursor: 'pointer' }}>
                <KPICard
                  title="Active Staff Devices"
                  value={String(staffSessions.length)}
                  icon="key"
                  color="var(--teal)"
                  hint="Active authenticated devices in use"
                />
              </div>
              <div onClick={() => scrollTo(eventsRef)} style={{ cursor: 'pointer' }}>
                <KPICard
                  title="Auth Telemetry (7d)"
                  value={String(authEvents.length)}
                  icon="activity"
                  color="var(--blue)"
                  hint="Platform sign-in events recorded"
                />
              </div>
            </KpiGrid>

            {/* Quick Section Anchor Pills */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink3)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Jump to:
              </span>
              <button
                type="button"
                onClick={() => scrollTo(accessRef)}
                className="btn btn-xs"
                style={{ borderRadius: 'var(--r-full, 999px)', background: 'var(--card-bg, #fff)', border: '1px solid var(--border)' }}
                data-ui-native-button=""
              >
                <Icon name="eye" size={12} color="var(--teal)" />
                <span>Customer Access ({activeSessions.length} active)</span>
              </button>
              <button
                type="button"
                onClick={() => scrollTo(mfaRef)}
                className="btn btn-xs"
                style={{ borderRadius: 'var(--r-full, 999px)', background: 'var(--card-bg, #fff)', border: '1px solid var(--border)' }}
                data-ui-native-button=""
              >
                <Icon name="shield" size={12} color="var(--gold)" />
                <span>2FA Roster ({mfaPct}%)</span>
              </button>
              <button
                type="button"
                onClick={() => scrollTo(devicesRef)}
                className="btn btn-xs"
                style={{ borderRadius: 'var(--r-full, 999px)', background: 'var(--card-bg, #fff)', border: '1px solid var(--border)' }}
                data-ui-native-button=""
              >
                <Icon name="key" size={12} color="var(--teal)" />
                <span>Device Sessions ({staffSessions.length})</span>
              </button>
              <button
                type="button"
                onClick={() => scrollTo(eventsRef)}
                className="btn btn-xs"
                style={{ borderRadius: 'var(--r-full, 999px)', background: 'var(--card-bg, #fff)', border: '1px solid var(--border)' }}
                data-ui-native-button=""
              >
                <Icon name="activity" size={12} color="var(--blue)" />
                <span>Sign-in Log ({authEvents.length})</span>
              </button>
            </div>

            {/* 2. Primary Operations: Customer Access Delegations */}
            {data.accessSessions && (
              <div ref={accessRef}>
                <Panel
                  title="Delegated customer access sessions"
                  sub={`${activeSessions.length} active · ${accessSessions.length} total recorded · Every action is logged with audit isolation`}
                  icon="eye"
                  flush
                >
                  <div className="console-sec-search-header">
                    <div style={{ flex: 1, minWidth: 220 }}>
                      <Input
                        aria-label="Search access sessions"
                        value={accessSearch}
                        onChange={(e) => setAccessSearch(e.target.value)}
                        placeholder="Search by customer, staff or purpose…"
                        className="bg-[var(--card-bg,var(--white))]"
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <Button
                        size="xs"
                        variant={accessFilter === 'active' ? 'default' : 'outline'}
                        onClick={() => setAccessFilter('active')}
                      >
                        Active ({activeSessions.length})
                      </Button>
                      <Button
                        size="xs"
                        variant={accessFilter === 'all' ? 'default' : 'outline'}
                        onClick={() => setAccessFilter('all')}
                      >
                        All ({accessSessions.length})
                      </Button>
                      <Button
                        size="xs"
                        variant={accessFilter === 'ended' ? 'default' : 'outline'}
                        onClick={() => setAccessFilter('ended')}
                      >
                        Ended / Revoked
                      </Button>
                    </div>
                  </div>

                  {filteredAccessSessions.length ? (
                    <DataTable headers={['Staff Member', 'Customer Account', 'Product & Scope', 'Authorization & Purpose', 'Time Window', 'Status', '']}>
                      {filteredAccessSessions.map((s: any) => {
                        const isLive = s.status === 'active' || s.status === 'pending_approval';
                        return (
                          <TR key={s.id}>
                            <TD nowrap>
                              <div className="console-cell-main">
                                <PersonAvatar name={s.staff_name} src={s.staff_avatar_url} size={28} />
                                <div>
                                  <div className="console-cell-title">{s.staff_name}</div>
                                  <div className="console-cell-sub">Staff account</div>
                                </div>
                              </div>
                            </TD>
                            <TD>
                              <div className="console-cell-main">
                                <CompanyAvatar name={s.customer_name} size={26} shape="square" />
                                <div>
                                  <Link to={`/console/customers/${s.tenant_id}`} style={{ color: 'var(--ink)', fontWeight: 600 }}>
                                    {s.customer_name}
                                  </Link>
                                  <div className="console-mono" style={{ fontSize: 10.5, color: 'var(--ink3)' }}>
                                    {s.tenant_id ? String(s.tenant_id).slice(0, 13) + '…' : ''}
                                  </div>
                                </div>
                              </div>
                            </TD>
                            <TD nowrap>
                              <div style={{ fontWeight: 600, color: 'var(--ink)' }}>
                                {s.app_id ? appName(s.app_id) : 'All products'}
                              </div>
                              <div style={{ display: 'flex', gap: 4, marginTop: 3 }}>
                                {Array.isArray(s.actions) && s.actions.map((act: string) => (
                                  <span
                                    key={act}
                                    style={{
                                      fontSize: 10,
                                      fontWeight: 600,
                                      textTransform: 'uppercase',
                                      padding: '1px 5px',
                                      borderRadius: 'var(--r-sm, 4px)',
                                      background: 'var(--bg)',
                                      border: '1px solid var(--border)',
                                      color: 'var(--ink2)',
                                    }}
                                  >
                                    {act}
                                  </span>
                                ))}
                              </div>
                            </TD>
                            <TD style={{ minWidth: 200 }}>
                              <div style={{ color: 'var(--ink)', fontSize: 13, lineHeight: 1.4 }}>
                                {s.purpose || 'No stated purpose'}
                              </div>
                              <div className="console-cell-sub" style={{ marginTop: 2 }}>
                                {s.basis === 'standing_authorization' ? 'Standing authorization agreement' : 'Explicit customer approval'}
                              </div>
                            </TD>
                            <TD nowrap>
                              <div style={{ fontSize: 12, fontWeight: 500, color: isLive ? 'var(--green)' : 'var(--ink3)' }}>
                                {s.ended_at
                                  ? `Ended ${fmtRel(s.ended_at)}`
                                  : s.expires_at
                                    ? `Expires in ${fmtRel(s.expires_at)}`
                                    : 'No expiry'}
                              </div>
                              <div className="console-cell-sub" style={{ fontSize: 11 }}>
                                {s.starts_at ? fmtDate(s.starts_at) : '—'}
                              </div>
                            </TD>
                            <TD nowrap>
                              <Pill kind="session" value={s.status} />
                            </TD>
                            <TD right nowrap>
                              {isLive && hasPerm(me, 'access.oversee') && (
                                <Button
                                  size="xs"
                                  variant="destructive"
                                  onClick={() => setRevokeModal({
                                    type: 'access',
                                    id: s.id,
                                    title: s.customer_name,
                                    subtitle: `Granted to ${s.staff_name} (${s.app_id ? appName(s.app_id) : 'All products'})`,
                                  })}
                                >
                                  Revoke
                                </Button>
                              )}
                            </TD>
                          </TR>
                        );
                      })}
                    </DataTable>
                  ) : (
                    <Empty
                      icon="eye"
                      title={accessSearch || accessFilter !== 'all' ? 'No matching access sessions' : 'No active access sessions'}
                    >
                      {accessSearch || accessFilter !== 'all'
                        ? 'Try clearing the search query or status filter.'
                        : 'Staff members are not currently accessing any customer accounts.'}
                    </Empty>
                  )}
                </Panel>
              </div>
            )}

            {/* 3. Balanced Two-Column Operations Layout: 2FA Compliance & Staff Device Sessions */}
            <div className="console-two">
              {/* Left Column: 2FA Enforcement Roster */}
              {data.staffMfa && (
                <div ref={mfaRef}>
                  <Panel
                    title="Two-factor authentication compliance"
                    sub={`${mfaOn} of ${mfaTotal} active staff enrolled (${mfaPct}% coverage)`}
                    icon="shield"
                    flush
                  >
                    <div style={{ padding: '14px 18px 10px', borderBottom: '1px solid var(--border)', background: 'var(--card-bg, #fff)' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, fontWeight: 600 }}>
                        <span style={{ color: 'var(--ink2)' }}>Enrollment status</span>
                        <span style={{ color: mfaOn === mfaTotal ? 'var(--green)' : 'var(--gold)' }}>{mfaPct}% Protected</span>
                      </div>
                      <div className="console-sec-meter">
                        <div
                          className="console-sec-meter-fill"
                          style={{
                            width: `${mfaPct}%`,
                            background: mfaOn === mfaTotal ? 'var(--green)' : 'var(--gold)',
                          }}
                        />
                      </div>
                      {missingMfaCount > 0 && (
                        <div
                          style={{
                            fontSize: 11.5,
                            color: 'var(--red)',
                            background: 'color-mix(in srgb, var(--red) 8%, var(--bg))',
                            padding: '6px 10px',
                            borderRadius: 'var(--r-sm, 6px)',
                            border: '1px solid color-mix(in srgb, var(--red) 20%, var(--border))',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 6,
                          }}
                        >
                          <Icon name="alertTriangle" size={13} />
                          <span>{missingMfaCount} staff without 2FA pose elevated credential risk.</span>
                        </div>
                      )}
                    </div>

                    <div className="console-sec-search-header">
                      <div style={{ flex: 1, minWidth: 140 }}>
                        <Input
                          aria-label="Filter staff roster"
                          value={mfaSearch}
                          onChange={(e) => setMfaSearch(e.target.value)}
                          placeholder="Search staff by name…"
                          className="bg-[var(--card-bg,var(--white))]"
                        />
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <Button
                          size="xs"
                          variant={mfaFilter === 'all' ? 'default' : 'outline'}
                          onClick={() => setMfaFilter('all')}
                        >
                          All ({mfaTotal})
                        </Button>
                        <Button
                          size="xs"
                          variant={mfaFilter === 'unprotected' ? 'default' : 'outline'}
                          onClick={() => setMfaFilter('unprotected')}
                        >
                          Unprotected ({missingMfaCount})
                        </Button>
                      </div>
                    </div>

                    {filteredMfa.length ? (
                      <ul className="console-sec-scroll-list">
                        {filteredMfa.map((s: any) => (
                          <li key={s.user_id}>
                            <PersonAvatar userId={s.user_id} name={s.name} size={30} />
                            <div className="console-list-main">
                              <div className="console-list-title">{s.name}</div>
                              <div className="console-mono" style={{ fontSize: 10.5, color: 'var(--ink3)' }}>
                                {String(s.user_id).slice(0, 16)}…
                              </div>
                            </div>
                            {s.mfa ? (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  fontSize: 11.5,
                                  fontWeight: 600,
                                  color: 'var(--green)',
                                  background: 'var(--green-l)',
                                  padding: '2px 8px',
                                  borderRadius: 'var(--r-sm, 6px)',
                                }}
                              >
                                <Icon name="checkCircle" size={12} />
                                <span>2FA On</span>
                              </span>
                            ) : (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  fontSize: 11.5,
                                  fontWeight: 700,
                                  color: 'var(--red)',
                                  background: 'color-mix(in srgb, var(--red) 12%, transparent)',
                                  padding: '2px 8px',
                                  borderRadius: 'var(--r-sm, 6px)',
                                }}
                              >
                                <Icon name="alertTriangle" size={12} />
                                <span>No 2FA</span>
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <Empty icon="shield" title="No staff match filter" />
                    )}
                  </Panel>
                </div>
              )}

              {/* Right Column: Active Staff Device Sessions */}
              {data.staffSessions && (
                <div ref={devicesRef}>
                  <Panel
                    title="Active staff device sessions"
                    sub={`${staffSessions.length} active hardware credentials`}
                    icon="key"
                    flush
                  >
                    <div className="console-sec-search-header">
                      <Input
                        aria-label="Filter device sessions"
                        value={deviceSearch}
                        onChange={(e) => setDeviceSearch(e.target.value)}
                        placeholder="Filter by staff name or device…"
                        className="bg-[var(--card-bg,var(--white))]"
                      />
                    </div>

                    {filteredSessions.length ? (
                      <ul className="console-sec-scroll-list">
                        {filteredSessions.map((d: any) => (
                          <li key={d.id}>
                            <PersonAvatar userId={d.user_id} name={d.name} size={30} />
                            <div className="console-list-main">
                              <div className="console-list-title">{d.name}</div>
                              <div style={{ fontSize: 11.5, color: 'var(--ink2)', display: 'flex', alignItems: 'center', gap: 6 }}>
                                <span>{d.device_label || 'Browser Session'}</span>
                                <span aria-hidden>·</span>
                                <span style={{ color: 'var(--green)', fontWeight: 600 }}>used {fmtRel(d.last_used_at)}</span>
                              </div>
                            </div>
                            {hasPerm(me, 'security.revoke') && (
                              <Button
                                size="xs"
                                variant="outline"
                                aria-label={`Revoke session of ${d.name}`}
                                onClick={() => setRevokeModal({
                                  type: 'device',
                                  id: d.id,
                                  title: d.name,
                                  subtitle: `Device: ${d.device_label || 'Browser Session'}`,
                                })}
                              >
                                Revoke
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <Empty icon="key" title="No active sessions" />
                    )}
                  </Panel>
                </div>
              )}
            </div>

            {/* 4. Bottom Full-Width Panel: Sign-in Telemetry Events (7 Days) */}
            {data.authEvents && (
              <div ref={eventsRef}>
                <Panel
                  title="Authentication telemetry & sign-in audit"
                  sub={`${authEvents.length} events recorded over the trailing 7 days`}
                  icon="activity"
                  flush
                >
                  <div className="console-sec-search-header">
                    <div style={{ flex: 1, minWidth: 200 }}>
                      <Input
                        aria-label="Filter auth events"
                        value={eventSearch}
                        onChange={(e) => setEventSearch(e.target.value)}
                        placeholder="Filter by user or event type…"
                        className="bg-[var(--card-bg,var(--white))]"
                      />
                    </div>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                      <Button
                        size="xs"
                        variant={eventFilter === 'all' ? 'default' : 'outline'}
                        onClick={() => setEventFilter('all')}
                      >
                        All ({authEvents.length})
                      </Button>
                      <Button
                        size="xs"
                        variant={eventFilter === 'login' ? 'default' : 'outline'}
                        onClick={() => setEventFilter('login')}
                      >
                        Sign-ins
                      </Button>
                      <Button
                        size="xs"
                        variant={eventFilter === 'totp' ? 'default' : 'outline'}
                        onClick={() => setEventFilter('totp')}
                      >
                        2FA
                      </Button>
                      <Button
                        size="xs"
                        variant={eventFilter === 'fail' ? 'default' : 'outline'}
                        onClick={() => setEventFilter('fail')}
                      >
                        Failures
                      </Button>
                    </div>
                  </div>

                  {filteredEvents.length ? (
                    <DataTable headers={['Event Classification', 'User Identity', 'Customer Tenant Context', 'Timestamp']}>
                      {filteredEvents.map((e: any) => {
                        const isFail = String(e.event_type).includes('fail') || String(e.event_type).includes('denied');
                        const isTotp = String(e.event_type).includes('totp') || String(e.event_type).includes('mfa');
                        return (
                          <TR key={e.id}>
                            <TD nowrap>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <span
                                  style={{
                                    width: 8,
                                    height: 8,
                                    borderRadius: '50%',
                                    background: isFail ? 'var(--red)' : isTotp ? 'var(--gold)' : 'var(--teal)',
                                    flexShrink: 0,
                                  }}
                                />
                                <div>
                                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--ink)', textTransform: 'capitalize' }}>
                                    {String(e.event_type).replace(/_/g, ' ')}
                                  </div>
                                  <div className="console-mono" style={{ fontSize: 10.5, color: 'var(--ink3)' }}>
                                    ID: {String(e.id).slice(0, 12)}…
                                  </div>
                                </div>
                              </div>
                            </TD>
                            <TD>
                              <div className="console-cell-main">
                                <PersonAvatar userId={e.user_id} name={e.user_name ?? 'User'} size={24} />
                                <span style={{ fontWeight: 500, color: 'var(--ink)' }}>
                                  {e.user_name ?? <span style={{ color: 'var(--ink3)' }}>Unknown user</span>}
                                </span>
                              </div>
                            </TD>
                            <TD nowrap>
                              {e.tenant_id ? (
                                <Link
                                  to={`/console/customers/${e.tenant_id}`}
                                  className="console-mono"
                                  style={{ fontSize: 11.5, color: 'var(--teal)', fontWeight: 500 }}
                                >
                                  {String(e.tenant_id).slice(0, 16)}…
                                </Link>
                              ) : (
                                <span style={{ color: 'var(--ink3)', fontSize: 12 }}>Platform / Staff</span>
                              )}
                            </TD>
                            <TD nowrap>
                              <div style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink)' }}>
                                {fmtRel(e.created_at)}
                              </div>
                              <div className="console-cell-sub" style={{ fontSize: 11 }}>
                                {fmtDate(e.created_at)}
                              </div>
                            </TD>
                          </TR>
                        );
                      })}
                    </DataTable>
                  ) : (
                    <Empty icon="activity" title="No events recorded" />
                  )}
                </Panel>
              </div>
            )}
          </div>
        )}
      </LoadState>

      {/* Revocation Confirmation Dialog */}
      {revokeModal && (
        <Dialog open onOpenChange={(o) => { if (!o && !revoking) setRevokeModal(null); }}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>
                {revokeModal.type === 'access' ? 'Revoke Customer Access Delegation' : 'Revoke Staff Device Session'}
              </DialogTitle>
            </DialogHeader>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: '12px 0' }}>
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 'var(--r-sm)',
                  background: 'color-mix(in srgb, var(--red) 8%, var(--bg))',
                  border: '1px solid color-mix(in srgb, var(--red) 20%, var(--border))',
                }}
              >
                <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)' }}>
                  {revokeModal.title}
                </div>
                {revokeModal.subtitle && (
                  <div style={{ fontSize: 12, color: 'var(--ink2)', marginTop: 2 }}>
                    {revokeModal.subtitle}
                  </div>
                )}
                <div style={{ fontSize: 12, color: 'var(--red)', marginTop: 8, fontWeight: 500 }}>
                  {revokeModal.type === 'access'
                    ? 'This immediately terminates the staff member’s delegated authorization to customer data.'
                    : 'The staff member will be immediately signed out on this device and must authenticate again.'}
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <label htmlFor="sec-revoke-reason" style={{ fontSize: 12, fontWeight: 700, color: 'var(--ink2)' }}>
                  Audit Reason (Optional)
                </label>
                <Input
                  id="sec-revoke-reason"
                  aria-label="Audit Reason (Optional)"
                  value={revokeReason}
                  onChange={(e) => setRevokeReason(e.target.value)}
                  placeholder="e.g. Investigation completed, device lost, security audit"
                  disabled={revoking}
                />
              </div>
            </div>

            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => setRevokeModal(null)}
                disabled={revoking}
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleRevokeSubmit}
                disabled={revoking}
              >
                {revoking ? 'Revoking…' : 'Confirm Revocation'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
