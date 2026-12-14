// Timezone-safe YYYY-MM-DD date helpers (all arithmetic in UTC).

export function parseDateUTC(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function formatDateUTC(dateObj) {
  const y = dateObj.getUTCFullYear();
  const m = String(dateObj.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(dateStr, offset) {
  const dt = parseDateUTC(dateStr);
  dt.setUTCDate(dt.getUTCDate() + offset);
  return formatDateUTC(dt);
}

export function diffDays(startStr, endStr) {
  const msPerDay = 24 * 60 * 60 * 1000;
  return Math.round((parseDateUTC(endStr) - parseDateUTC(startStr)) / msPerDay);
}

export function formatHumanDate(dateStr, includeYear = false) {
  const opts = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (includeYear) opts.year = 'numeric';
  return parseDateUTC(dateStr).toLocaleDateString('en-US', opts);
}

export function formatShortDate(dateStr, includeYear = false) {
  const opts = { month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (includeYear) opts.year = 'numeric';
  return parseDateUTC(dateStr).toLocaleDateString('en-US', opts);
}

export function getTodayLocalStr() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
