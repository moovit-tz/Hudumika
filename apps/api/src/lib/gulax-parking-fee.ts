/**
 * Parking charge for one visit, from the visit's own movement log.
 * Pure: the route supplies the intervals (which space, from when to when)
 * and the branch tariff in force; nothing here reads the clock except `now`.
 *
 * Rules (each shown to the customer as a line of the explanation):
 *   - only time in chargeable spaces counts (parking, secure storage,
 *     collection, reception); time in a workshop bay, inspection or a wash
 *     lane is service time and free unless the tariff says otherwise;
 *   - a grace period applies once, at the start;
 *   - started hours are charged at the hourly rate, capped per 24-hour block;
 *   - every local overnight cutoff (e.g. 22:00) passed while on site adds the
 *     overnight fee;
 *   - a lost ticket adds its fee; a recorded waiver makes the charge zero.
 */

export type Interval = { start: Date; end: Date | null; spaceType: string | null };
export type Tariff = {
  grace_minutes: number; hourly_rate: number; daily_cap: number | null; overnight_fee: number; overnight_cutoff: string;
  lost_ticket_fee: number; charge_during_service: boolean; currency: string;
};
export type ParkingCharge = {
  minutes_on_site: number; chargeable_minutes: number; billed_hours: number; hourly_total: number;
  nights: number; overnight_total: number; lost_ticket_fee: number; total: number; waived: boolean; lines: string[];
};

const SERVICE_SPACES = new Set(['workshop_bay', 'inspection', 'wash_lane']);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Wall-clock hour/minute of an instant in a time zone. */
function localMinutes(d: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(d);
  const h = Number(parts.find(p => p.type === 'hour')!.value), m = Number(parts.find(p => p.type === 'minute')!.value);
  return h * 60 + m;
}

/** How many times the local cutoff time occurs inside [start, end). */
export function cutoffsPassed(start: Date, end: Date, cutoff: string, tz: string): number {
  const [ch, cm] = cutoff.split(':').map(Number);
  const cut = ch * 60 + cm;
  let count = 0;
  // Step through the stay one local day at a time (bounded: 400 days).
  let t = new Date(start.getTime());
  const startLocal = localMinutes(t, tz);
  let firstGap = cut - startLocal;
  if (firstGap <= 0) firstGap += 24 * 60;
  t = new Date(start.getTime() + firstGap * 60_000);
  for (let i = 0; i < 400 && t < end; i++) {
    count++;
    t = new Date(t.getTime() + 24 * 60 * 60_000);
  }
  return count;
}

export function computeParkingCharge(p: { intervals: Interval[]; tariff: Tariff; now: Date; tz: string; waived?: boolean; lostTicket?: boolean }): ParkingCharge {
  const { tariff: t } = p;
  const lines: string[] = [];
  const closed = p.intervals.map(i => ({ ...i, end: i.end ?? p.now })).filter(i => i.end > i.start).sort((a, b) => +a.start - +b.start);
  const minutesOf = (i: { start: Date; end: Date }) => (+i.end - +i.start) / 60_000;
  const onSite = closed.reduce((s, i) => s + minutesOf(i), 0);
  const chargeableIntervals = closed.filter(i => t.charge_during_service || !SERVICE_SPACES.has(i.spaceType ?? ''));
  const chargeable = chargeableIntervals.reduce((s, i) => s + minutesOf(i), 0);
  if (onSite - chargeable > 0.5) lines.push(`${Math.round(onSite - chargeable)} min in service bays not charged`);

  // Hourly part, per 24-hour block of chargeable time, capped.
  let billedHours = 0, hourly = 0;
  const afterGrace = Math.max(0, chargeable - t.grace_minutes);
  if (chargeable <= t.grace_minutes) lines.push(`Within ${t.grace_minutes} min grace`);
  else {
    if (t.grace_minutes) lines.push(`${t.grace_minutes} min grace`);
    let remaining = afterGrace;
    while (remaining > 0) {
      const block = Math.min(remaining, 24 * 60);
      const hours = Math.ceil(block / 60 - 1e-9);
      const fee = hours * t.hourly_rate;
      const capped = t.daily_cap != null ? Math.min(fee, t.daily_cap) : fee;
      billedHours += hours; hourly += capped;
      if (capped < fee) lines.push(`${hours} h capped at the daily rate`);
      remaining -= block;
    }
    lines.push(`${billedHours} h × ${t.hourly_rate} ${t.currency}${t.daily_cap != null ? ` (daily cap ${t.daily_cap})` : ''}`);
  }

  // Overnight: cutoffs passed during the whole stay on site.
  const first = closed[0], last = closed[closed.length - 1];
  const nights = first && t.overnight_fee > 0 ? cutoffsPassed(first.start, last.end, t.overnight_cutoff, p.tz) : 0;
  const overnight = nights * t.overnight_fee;
  if (nights) lines.push(`${nights} night${nights > 1 ? 's' : ''} past ${t.overnight_cutoff} × ${t.overnight_fee} ${t.currency}`);

  const lost = p.lostTicket ? t.lost_ticket_fee : 0;
  if (lost) lines.push(`Lost ticket ${lost} ${t.currency}`);
  const total = p.waived ? 0 : round2(hourly + overnight + lost);
  if (p.waived) lines.push('Parking waived');
  return {
    minutes_on_site: Math.round(onSite), chargeable_minutes: Math.round(chargeable), billed_hours: billedHours, hourly_total: round2(hourly),
    nights, overnight_total: round2(overnight), lost_ticket_fee: lost, total, waived: !!p.waived, lines,
  };
}
