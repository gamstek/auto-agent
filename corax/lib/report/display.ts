// Display precision only: raw export and calculations retain the source values.
export const decimals = { pp0: 9, pressure: 6, uptake: 4 };
export function displayNumber(value: unknown, digits: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';
}
function clock(value: unknown) {
  if (typeof value !== 'string') return;
  const m = /^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return;
  const [year, month, day, h, min, s] = m.slice(1).map(Number);
  const ms = Date.UTC(year, month - 1, day, h, min, s),
    d = new Date(ms);
  if (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day &&
    h < 24 &&
    min < 60 &&
    s < 60
  )
    return ms;
}
export function elapsedClock(start: unknown, end: unknown) {
  const a = clock(start),
    b = clock(end);
  if (a === undefined || b === undefined || b < a) return undefined;
  const minutes = Math.floor((b - a) / 60_000);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
