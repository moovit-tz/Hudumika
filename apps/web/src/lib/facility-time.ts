/**
 * Facility-local time. Dock schedules are read and entered in the facility's own timezone
 * (seal_compartments.timezone), whatever the browser's zone is; the API stores instants.
 */

/** Offset (ms) of `tz` from UTC at instant `at`. */
function offsetMs(tz: string, at: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(at).reduce<Record<string, string>>((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute), Number(parts.second));
  return asUtc - (at.getTime() - at.getMilliseconds());
}

/** "2026-12-08T14:30" read as wall-clock time in `tz` → ISO instant. */
export function zonedToIso(local: string, tz: string): string {
  const [d, t = '00:00'] = local.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [hh, mm] = t.split(':').map(Number);
  const guess = Date.UTC(y, m - 1, day, hh, mm);
  // Two passes settle DST edges (the offset at the guess vs at the corrected instant).
  let inst = guess - offsetMs(tz, new Date(guess));
  inst = guess - offsetMs(tz, new Date(inst));
  return new Date(inst).toISOString();
}

/** ISO instant → "YYYY-MM-DDTHH:mm" wall-clock in `tz` (for datetime-local inputs). */
export function isoToZonedInput(iso: string, tz: string): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    .formatToParts(new Date(iso)).reduce<Record<string, string>>((acc, x) => { acc[x.type] = x.value; return acc; }, {});
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function todayIn(tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

/** Time of day in the facility zone, e.g. "14:30" (adds the date when it is a different day). */
export function fmtTime(iso: string | null | undefined, tz: string, refDate?: string): string {
  if (!iso) return '—';
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
  const date = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
  if (refDate && date !== refDate) return `${new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short' }).format(new Date(iso))} ${time}`;
  return time;
}

export function fmtDateTime(iso: string | null | undefined, tz: string): string {
  if (!iso) return '—';
  return new Intl.DateTimeFormat('en-GB', { timeZone: tz, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(iso));
}

export function minutesBetween(a: string | Date, b: string | Date) {
  return Math.round((+new Date(b) - +new Date(a)) / 60000);
}
