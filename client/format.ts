export const esc = (s: unknown): string =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

type Maybe = number | null | undefined;

export const pct = (x: Maybe, digits = 2): string => (x == null ? '–' : (x * 100).toFixed(digits) + '%');
export const ms = (x: Maybe): string => (x == null ? '–' : Math.round(x).toLocaleString() + ' ms');
export const usd = (x: Maybe): string => (x == null ? '–' : '$' + Math.round(x).toLocaleString());
export const compact = (x: Maybe): string =>
  x == null ? '–' : new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(x);

export interface Change {
  /** Relative change, e.g. 0.25 = +25%. null when it can't be computed. */
  ratio: number | null;
  text: string;
  cls: 'worse' | 'better' | '';
}

/**
 * Relative change vs a baseline. For every metric on this page higher = worse.
 * `bad` is the relative rise worth highlighting; `min` an absolute floor.
 */
export function change(now: Maybe, before: Maybe, { bad = 0.1, min = 0 } = {}): Change {
  if (now == null || !before) return { ratio: null, text: '–', cls: '' };
  const r = (now - before) / before;
  const text = (r >= 0 ? '+' : '') + Math.round(r * 100) + '%';
  const cls = r >= bad && Math.abs(now - before) >= min ? 'worse' : r <= -bad ? 'better' : '';
  return { ratio: r, text, cls };
}

export const shortDate = (iso: string): string =>
  new Date(iso + 'T00:00:00Z').toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' });

export function addDays(iso: string, delta: number): string {
  const d = new Date(iso + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}
