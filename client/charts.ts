import { esc, shortDate } from './format.ts';

export interface SparkOptions {
  w?: number;
  h?: number;
  color?: string;
  area?: boolean;
  label?: string;
}

/** Tiny inline trend line. Nulls are skipped (never plotted as 0). */
export function spark(values: (number | null)[], { w = 120, h = 28, color = 'var(--accent)', area = false, label = 'trend' }: SparkOptions = {}): string {
  const present = values.filter((v): v is number => v !== null);
  if (present.length < 2) return '';
  const max = Math.max(...present) || 1;
  const step = w / (values.length - 1);
  const pts = values.flatMap((v, i) => (v === null ? [] : [[i * step, h - 2 - (v / max) * (h - 4)] as const]));
  const line = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
  const fill = area
    ? `<polygon points="${line} ${pts[pts.length - 1]![0].toFixed(1)},${h} ${pts[0]![0].toFixed(1)},${h}" fill="${color}" opacity=".12"/>`
    : '';
  return `<svg viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" preserveAspectRatio="none" role="img" aria-label="${esc(label)}">${fill}<polyline fill="none" stroke="${color}" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" points="${line}"/></svg>`;
}

export interface Point {
  date: string;
  value: number | null;
}

export interface LineChartOptions {
  points: Point[];
  format: (v: number) => string;
  color: string;
  label: string;
  /** Dates to shade (e.g. the "recent" comparison window). */
  highlight?: string[];
}

const W = 520, H = 190, L = 46, R = 10, TOP = 10, B = 24;

/** Interactive SVG line chart: crosshair + tooltip on hover/touch. */
export function mountLineChart(host: HTMLElement, { points, format, color, label, highlight = [] }: LineChartOptions): void {
  const have = points.filter((p) => p.value !== null);
  if (have.length < 2) {
    host.innerHTML = '<p class="muted small">Not enough data.</p>';
    return;
  }
  const max = Math.max(...have.map((p) => p.value!)) * 1.1 || 1;
  const last = points.length - 1;
  const x = (i: number) => L + (i / last) * (W - L - R);
  const y = (v: number) => TOP + (1 - v / max) * (H - TOP - B);

  const grid = [0, 0.5, 1]
    .map((f) => max * f)
    .map((t) => `<line x1="${L}" x2="${W - R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text class="axis" x="${L - 6}" y="${y(t) + 3}" text-anchor="end">${esc(format(t))}</text>`)
    .join('');
  const ends = [0, last]
    .map((i) => `<text class="axis" x="${x(i)}" y="${H - 6}" text-anchor="${i ? 'end' : 'start'}">${shortDate(points[i]!.date)}</text>`)
    .join('');

  const hi = new Set(highlight);
  const idx = points.flatMap((p, i) => (hi.has(p.date) ? [i] : []));
  const band = idx.length
    ? `<rect x="${x(idx[0]!) - 2}" y="${TOP}" width="${x(idx[idx.length - 1]!) - x(idx[0]!) + 4}" height="${H - TOP - B}" fill="var(--accent)" opacity=".08" rx="3"/>`
    : '';

  // Break the line at nulls instead of bridging over missing data.
  const segments: string[] = [];
  let run: string[] = [];
  points.forEach((p, i) => {
    if (p.value === null) { if (run.length) segments.push(run.join(' ')); run = []; return; }
    run.push(`${x(i).toFixed(1)},${y(p.value).toFixed(1)}`);
  });
  if (run.length) segments.push(run.join(' '));
  const lines = segments.map((s) => `<polyline fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${s}"/>`).join('');

  host.classList.add('chart');
  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">
      ${grid}${band}${ends}${lines}
      <g class="cross"><line id="xl" y1="${TOP}" y2="${H - B}" stroke="var(--muted)" stroke-dasharray="3 3"/><circle id="xd" r="4.5" fill="${color}" stroke="var(--card)" stroke-width="2"/></g>
    </svg>
    <div class="tip" role="presentation"></div>`;

  const svg = host.querySelector('svg')!;
  const line = host.querySelector<SVGLineElement>('#xl')!;
  const dot = host.querySelector<SVGCircleElement>('#xd')!;
  const tip = host.querySelector<HTMLElement>('.tip')!;
  line.removeAttribute('id'); dot.removeAttribute('id'); // ids must stay unique across charts

  const show = (clientX: number) => {
    const rect = svg.getBoundingClientRect();
    const vbX = ((clientX - rect.left) / rect.width) * W;
    let i = Math.round(((vbX - L) / (W - L - R)) * last);
    i = Math.max(0, Math.min(last, i));
    const p = points[i]!;
    host.classList.add('hover');
    line.setAttribute('x1', String(x(i))); line.setAttribute('x2', String(x(i)));
    const scale = rect.width / W;
    if (p.value === null) {
      dot.setAttribute('cx', '-99'); dot.setAttribute('cy', '-99');
      tip.textContent = `${shortDate(p.date)}: no data`;
      tip.style.top = `${(TOP + 20) * scale}px`;
    } else {
      dot.setAttribute('cx', String(x(i))); dot.setAttribute('cy', String(y(p.value)));
      tip.textContent = `${shortDate(p.date)} · ${format(p.value)}`;
      tip.style.top = `${(y(p.value) - 10) * scale}px`;
    }
    tip.style.left = `${Math.max(50, Math.min(rect.width - 50, x(i) * scale))}px`;
  };
  svg.addEventListener('pointermove', (e) => show(e.clientX));
  svg.addEventListener('pointerdown', (e) => show(e.clientX));
  svg.addEventListener('pointerleave', () => host.classList.remove('hover'));
}
