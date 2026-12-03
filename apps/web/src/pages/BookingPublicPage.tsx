import React, { useEffect, useRef, useState } from 'react';
import { useParams } from '../lib/router.js';
import { apiFetch } from '../lib/api.js';
import { Icon } from '../components/Icon.js';
import { PageLoading } from '../components/ui/spinner.js';
import { PersonAvatar } from '../components/PersonAvatar.js';

export interface PublicBookingPage {
  id: string; title: string; description: string | null; hostName: string;
  durationMinutes: number; bufferMinutes: number; workingDays: number[];
  workingStartTime: string; workingEndTime: string; timezone: string; bookingWindowDays: number;
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatISODate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Public, unauthenticated scheduling page — reachable at /book/:slug with
 *  no Hudumika account, the same way sign/public/:token and site/:tenantSlug
 *  work (see App.tsx). Resolves everything through the tenant-less
 *  booking-public API (booking.routes.ts), which looks up the owning tenant
 *  from the slug server-side.
 *
 *  `initialPage` is the page the Next server already loaded for this slug
 *  (apps/next/app/book); the page then skips its own first fetch. The date
 *  picker depends on the visitor's clock and timezone, so it renders only
 *  once the page is running in the browser. */
export function BookingPublicPage({ initialPage }: { initialPage?: PublicBookingPage | null } = {}) {
  const { slug } = useParams<{ slug: string }>();
  const [page, setPage] = useState<PublicBookingPage | null | undefined>(initialPage); // undefined = loading, null = not found
  const seeded = useRef(initialPage !== undefined);
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [selectedDate, setSelectedDate] = useState(() => new Date());
  const [slots, setSlots] = useState<string[] | null>(null);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [confirmed, setConfirmed] = useState<{ start: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!slug) return;
    if (seeded.current) { seeded.current = false; return; }
    apiFetch(`/v1/booking-public/${slug}`).then(res => setPage(res.data)).catch(() => setPage(null));
  }, [slug]);

  useEffect(() => {
    if (!slug || !page || !mounted) return;
    setSlotsLoading(true);
    setSlots(null);
    setSelectedSlot(null);
    apiFetch(`/v1/booking-public/${slug}/slots?date=${formatISODate(selectedDate)}`)
      .then(res => setSlots(res.data || []))
      .catch(() => setSlots([]))
      .finally(() => setSlotsLoading(false));
  }, [slug, page, selectedDate, mounted]);

  async function handleBook() {
    if (!slug || !selectedSlot || !name.trim() || !email.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch(`/v1/booking-public/${slug}`, {
        method: 'POST',
        body: JSON.stringify({ slotStart: selectedSlot, name: name.trim(), email: email.trim(), notes: notes.trim() || undefined }),
      });
      setConfirmed({ start: res.data.start });
    } catch (err: any) {
      setError(err?.message || 'That slot is no longer available — pick another.');
      setSelectedSlot(null);
      // Re-fetch so the just-taken slot disappears from the list.
      apiFetch(`/v1/booking-public/${slug}/slots?date=${formatISODate(selectedDate)}`).then(res => setSlots(res.data || [])).catch(() => {});
    } finally {
      setSubmitting(false);
    }
  }

  const page_ = page; // narrow for TS below

  return (
    <div style={{ minHeight: '100vh', background: 'var(--bg)', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: '48px 16px', boxSizing: 'border-box' }}>
      <div style={{ width: 'min(720px, 100%)', background: 'var(--white)', borderRadius: 'var(--r-lg)', boxShadow: 'var(--elev-lg)', overflow: 'hidden' }}>
        {page === undefined && (
          <PageLoading />
        )}

        {page === null && (
          <div style={{ padding: 60, textAlign: 'center' }}>
            <div style={{ fontSize: 17, fontWeight: 600, color: 'var(--ink)', marginBottom: 6 }}>This booking page isn't available</div>
            <div style={{ fontSize: 13.5, color: 'var(--ink3)' }}>The link may be incorrect, or the page has been turned off.</div>
          </div>
        )}

        {page_ && !confirmed && (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 320px) 1fr', minHeight: 480 }}>
            {/* Left Column: Host & Event Details */}
            <div style={{ padding: '32px 28px', borderRight: '1px solid var(--border)', background: 'var(--bg)', display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <PersonAvatar name={page_.hostName} size={38} hideStatus />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--ink)' }}>{page_.hostName}</div>
                  <div style={{ fontSize: 11, color: 'var(--ink3)' }}>Verified Host</div>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 20, fontWeight: 700, color: 'var(--ink)', lineHeight: 1.3 }}>{page_.title}</div>
                {page_.description && <div style={{ fontSize: 13, color: 'var(--ink2)', marginTop: 8, lineHeight: 1.5 }}>{page_.description}</div>}
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 'auto', paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ink2)', fontWeight: 500 }}>
                  <Icon name="clock" size={15} color="var(--teal)" />
                  <span>{page_.durationMinutes} minutes</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ink2)', fontWeight: 500 }}>
                  <Icon name="video" size={15} color="var(--teal)" />
                  <span>Bliss WebRTC Video Link</span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--ink2)', fontWeight: 500 }}>
                  <Icon name="globe" size={15} color="var(--ink3)" />
                  <span>{page_.timezone}</span>
                </div>
              </div>
            </div>

            {/* Right Column: Date & Slot Picker */}
            <div style={{ padding: 28, display: 'flex', flexDirection: 'column', gap: 18, background: 'var(--white)' }}>
              {!mounted && <div style={{ fontSize: 13, color: 'var(--ink3)', textAlign: 'center', padding: '32px 0' }}>Checking slot availability…</div>}
              {mounted && <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                <button aria-label="Previous"
                  type="button"
                  onClick={() => setSelectedDate(d => new Date(d.getTime() - 86400000))}
                  disabled={formatISODate(selectedDate) <= formatISODate(new Date())}
                  style={{ background: 'none', border: 'none', cursor: 'pointer', padding: "var(--action-py) var(--space-md)", display: 'flex', color: 'var(--ink3)', opacity: formatISODate(selectedDate) <= formatISODate(new Date()) ? 0.3 : 1 }}
                 data-ui-native-button="">
                  <Icon name="chevronLeft" size={18} />
                </button>
                <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--ink)' }}>
                  {selectedDate.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                </div>
                <button aria-label="Next" type="button" onClick={() => setSelectedDate(d => new Date(d.getTime() + 86400000))} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: "var(--action-py) var(--space-md)", display: 'flex', color: 'var(--ink3)' }} data-ui-native-button="">
                  <Icon name="chevronRight" size={18} />
                </button>
              </div>

              {!page_.workingDays.includes(selectedDate.getDay()) && (
                <div style={{ fontSize: 13, color: 'var(--ink3)', textAlign: 'center', padding: '32px 0' }}>
                  Not available on {WEEKDAY_SHORT[selectedDate.getDay()]}s — pick another day above.
                </div>
              )}

              {page_.workingDays.includes(selectedDate.getDay()) && (
                <>
                  {slotsLoading && <div style={{ fontSize: 13, color: 'var(--ink3)', textAlign: 'center', padding: '32px 0' }}>Checking slot availability…</div>}
                  {!slotsLoading && slots && slots.length === 0 && (
                    <div style={{ fontSize: 13, color: 'var(--ink3)', textAlign: 'center', padding: '32px 0' }}>No open time slots on this day.</div>
                  )}
                  {!slotsLoading && slots && slots.length > 0 && (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(100px, 1fr))', gap: 10 }}>
                      {slots.map(s => {
                        const d = new Date(s);
                        const sel = selectedSlot === s;
                        return (
                          <button
                            key={s} type="button" onClick={() => setSelectedSlot(s)}
                            style={{
                              padding: "var(--action-py) var(--space-md)", borderRadius: 'var(--r)', fontSize: "var(--text-base)", fontWeight: 600, cursor: 'pointer',
                              border: `1px solid ${sel ? 'hsl(var(--primary))' : 'var(--border)'}`,
                              background: sel ? 'hsl(var(--primary))' : 'var(--white)', color: sel ? 'hsl(var(--primary-foreground))' : 'var(--ink)',
                              transition: 'all 0.15s ease', boxShadow: sel ? '0 2px 8px var(--teal-m)' : 'none',
                            }}
                           data-ui-native-button="">
                            {d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </>
              )}

              {selectedSlot && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingTop: 16, borderTop: '1px solid var(--border)' }}>
                  <div style={{ fontSize: 13.5, fontWeight: 700, color: 'var(--ink)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Icon name="checkCircle" size={15} color="var(--teal)" />
                    <span>{new Date(selectedSlot).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
                  </div>
                  <input data-ui-field="input" value={name} onChange={e => setName(e.target.value)} placeholder="Your full name" style={{ padding: "var(--ds-input-py) var(--space-md)", border: '1px solid var(--border)', borderRadius: 'var(--r)', fontSize: "var(--text-base)" }} />
                  <input data-ui-field="input" value={email} onChange={e => setEmail(e.target.value)} type="email" placeholder="Your email address" style={{ padding: "var(--ds-input-py) var(--space-md)", border: '1px solid var(--border)', borderRadius: 'var(--r)', fontSize: "var(--text-base)" }} />
                  <textarea data-ui-field="textarea" value={notes} onChange={e => setNotes(e.target.value)} placeholder="Share anything that will help prepare for our meeting (optional)" rows={2} style={{ padding: "var(--ds-input-py) var(--space-md)", border: '1px solid var(--border)', borderRadius: 'var(--r)', fontSize: "var(--text-base)", resize: 'none' }} />
                  {error && <div style={{ fontSize: 12.5, color: 'var(--red)' }}>{error}</div>}
                  <button
                    type="button" onClick={handleBook} disabled={submitting || !name.trim() || !email.trim()}
                    style={{
                      padding: "var(--action-py) var(--space-md)", border: 'none', borderRadius: 'var(--r)', cursor: submitting ? 'default' : 'pointer',
                      fontWeight: 700, fontSize: "var(--text-base)", background: 'hsl(var(--primary))', color: 'hsl(var(--primary-foreground))',
                      opacity: (submitting || !name.trim() || !email.trim()) ? 0.6 : 1, transition: 'all 0.15s ease',
                      boxShadow: '0 2px 8px var(--teal-m)',
                    }}
                   data-ui-native-button="">
                    {submitting ? 'Confirming Booking…' : 'Confirm Meeting Booking'}
                  </button>
                </div>
              )}
              </>}
            </div>
          </div>
        )}

        {page_ && confirmed && (
          <div style={{ padding: '56px 32px', textAlign: 'center' }}>
            <div style={{ width: 56, height: 56, borderRadius: '50%', background: 'var(--green-l)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 20px' }}>
              <Icon name="check" size={26} color="var(--green)" />
            </div>
            <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--ink)', marginBottom: 8 }}>You're all scheduled!</div>
            <div style={{ fontSize: 14, color: 'var(--ink2)', lineHeight: 1.6 }}>
              <strong>{page_.title}</strong> with {page_.hostName}<br />
              <span style={{ color: 'var(--teal)', fontWeight: 600 }}>{new Date(confirmed.start).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</span>
            </div>
            <div style={{ fontSize: 13, color: 'var(--ink3)', marginTop: 16 }}>A calendar invitation with Bliss video link has been sent to <strong>{email}</strong>.</div>
          </div>
        )}
      </div>
    </div>
  );
}
