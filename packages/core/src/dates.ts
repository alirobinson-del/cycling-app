// Calendar helpers. Dates are plain "YYYY-MM-DD" strings in the rider's local zone
// (Europe/London); arithmetic is done in UTC so DST never shifts a day.

const DAY_MS = 86_400_000;

export function toDate(d: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error(`Bad date: ${d}`);
  return new Date(`${d}T00:00:00Z`);
}

export function fmt(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: string, n: number): string {
  return fmt(new Date(toDate(d).getTime() + n * DAY_MS));
}

export function daysBetween(a: string, b: string): number {
  return Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY_MS);
}

/** Monday of the ISO week containing d. */
export function weekStart(d: string): string {
  const dow = (toDate(d).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(d, -dow);
}

export function range(start: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(start, i));
}
