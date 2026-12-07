import type { Meta, ServiceSummary, Status, Summary } from '../src/types.ts';
import { addDays, change, compact, esc, ms, pct, shortDate, usd, type Change } from './format.ts';
import { mountLineChart, spark } from './charts.ts';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} missing from page`);
  return el as T;
};

type SortKey = 'service' | 'errorRate' | 'errorDelta' | 'p95' | 'p95Delta' | 'cost';

interface State {
  service: string;
  from: string;
  to: string;
  status: Status | '';
  search: string;
  sort: { key: SortKey; dir: 1 | -1 } | null;
  selected: string | null;
  meta: Meta | null;
  summary: Summary | null;
}

const state: State = { service: '', from: '', to: '', status: '', search: '', sort: null, selected: null, meta: null, summary: null };

/* ---------- data ---------- */

async function api<T>(path: string): Promise<T> {
  const res = await fetch(path);
  const body: unknown = await res.json();
  if (!res.ok) throw new Error((body as { error?: string }).error || res.statusText);
  return body as T;
}

let requestId = 0; // ignore responses that arrive out of order

async function refresh(): Promise<void> {
  const id = ++requestId;
  const q = new URLSearchParams();
  if (state.service) q.set('service', state.service);
  if (state.from) q.set('from', state.from);
  if (state.to) q.set('to', state.to);
  try {
    const summary = await api<Summary>('/api/summary?' + q);
    if (id !== requestId) return;
    $('error').hidden = true;
    state.summary = summary;
    render();
  } catch (e) {
    if (id !== requestId) return;
    const box = $('error');
    box.textContent = e instanceof Error ? e.message : String(e);
    box.hidden = false;
  }
}

/* ---------- derived ---------- */

interface Day { date: string; requests: number; errors: number; cost: number | null }

/** Sum the per-service daily rows into one all-services series. */
function overallDaily(s: Summary): Day[] {
  const byDate = new Map<string, Day>();
  for (const svc of s.services) {
    for (const d of svc.daily) {
      const day = byDate.get(d.date) ?? { date: d.date, requests: 0, errors: 0, cost: null };
      day.requests += d.requests;
      day.errors += (d.errorRate ?? 0) * d.requests;
      if (d.cost !== null) day.cost = (day.cost ?? 0) + d.cost;
      byDate.set(d.date, day);
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

const deltas = (x: ServiceSummary, s: Summary): { err: Change; lat: Change } => ({
  err: s.window && x.recent && x.prior ? change(x.recent.errorRate, x.prior.errorRate, { bad: 0.5 }) : { ratio: null, text: '–', cls: '' },
  lat: s.window && x.recent && x.prior ? change(x.recent.p95, x.prior.p95, { bad: 0.3, min: 50 }) : { ratio: null, text: '–', cls: '' },
});

/* ---------- rendering ---------- */

function render(): void {
  const s = state.summary;
  if (!s) return;
  $('sub').textContent = s.range.from && s.range.to
    ? `${shortDate(s.range.from)} → ${shortDate(s.range.to)} · ${s.range.days} days · ${s.services.length} service${s.services.length === 1 ? '' : 's'}`
    : 'No data in this range';
  renderPresets();
  renderKpis(s);
  renderAttention(s);
  renderTable(s);
  renderDrawer(s);
}

function renderPresets(): void {
  const end = state.meta?.to;
  document.querySelectorAll<HTMLButtonElement>('#presets button').forEach((b) => {
    const days = Number(b.dataset.days);
    const active = days === 0
      ? !state.from && !state.to
      : !!end && state.to === end && state.from === addDays(end, -(days - 1));
    b.classList.toggle('on', active);
    b.setAttribute('aria-pressed', String(active));
  });
}

function trendNote(c: Change, windowDays: number): string {
  return `<span class="delta ${c.cls}">${c.text}</span> vs prior ${windowDays}d`;
}

function renderKpis(s: Summary): void {
  const t = s.totals;
  const w = s.window;
  const days = overallDaily(s);
  const critical = s.services.filter((x) => x.status === 'critical').length;
  const worst = s.services.find((x) => x.status !== 'ok');

  const errC = w && t.recent && t.prior ? change(t.recent.errorRate, t.prior.errorRate, { bad: 0.25 }) : null;
  const costC = w && t.recent && t.prior ? change(t.recent.costPerDay, t.prior.costPerDay, { bad: 0.15 }) : null;
  const reqC = w && t.recent && t.prior ? change(t.recent.requests, t.prior.requests, { bad: Infinity }) : null;

  const attentionNote = !w
    ? 'Range too short to compare trends'
    : worst
      ? `${critical ? `${critical} critical · ` : ''}worst: <b>${esc(worst.service)}</b>`
      : `All stable vs the prior ${w.days} days`;

  $('kpis').innerHTML = `
    <div class="card ${s.attention ? 'bad' : w ? 'good' : ''}">
      <div class="label">Needs attention</div>
      <div class="value">${s.attention} <small>of ${s.services.length} services</small></div>
      <div class="note">${attentionNote}</div>
    </div>
    <div class="card">
      <div class="label">Error rate</div>
      <div class="value">${pct(t.errorRate)}</div>
      <div class="note">${w && t.recent && errC ? `last ${w.days}d ${pct(t.recent.errorRate)} · ${trendNote(errC, w.days)}` : 'No trend for this range'}</div>
      <div class="spark">${spark(days.map((d) => (d.requests ? d.errors / d.requests : null)), { w: 220, h: 34, area: true, label: 'Overall daily error rate' })}</div>
    </div>
    <div class="card">
      <div class="label">Requests</div>
      <div class="value">${compact(t.requests)}</div>
      <div class="note">${w && reqC ? `<span class="delta">${reqC.text}</span> vs prior ${w.days}d` : ''}</div>
      <div class="spark">${spark(days.map((d) => d.requests), { w: 220, h: 34, area: true, color: 'var(--muted)', label: 'Daily requests' })}</div>
    </div>
    <div class="card">
      <div class="label">Spend</div>
      <div class="value">${usd(t.cost)}</div>
      <div class="note">${w && costC ? trendNote(costC, w.days) + ' (per day)' : ''}${t.cost !== null && t.costDays < s.range.days ? ' · some days missing' : ''}</div>
      <div class="spark">${spark(days.map((d) => d.cost), { w: 220, h: 34, area: true, color: 'var(--accent)', label: 'Daily spend' })}</div>
    </div>`;
}

const ICON = {
  warn: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3 18 17H2z"/><path d="M10 8v4M10 14.5v.01"/></svg>',
  ok: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m4 10.5 4 4 8-9"/></svg>',
};

function renderAttention(s: Summary): void {
  const el = $('attention');
  if (!s.window) {
    el.innerHTML = `<li class="none"><span class="ico">${ICON.warn}</span><span class="d">Pick a range of at least 6 days to compare recent vs prior.</span></li>`;
    return;
  }
  if (!s.insights.length) {
    el.innerHTML = `<li class="none"><span class="ico">${ICON.ok}</span><span><span class="t">Nothing is getting meaningfully worse.</span> <span class="d">Compared the last ${s.window.days} days with the ${s.window.days} before.</span></span></li>`;
    return;
  }
  el.innerHTML = s.insights.map((i) => `
    <li class="${i.severity}" data-service="${esc(i.service)}" tabindex="0" role="button">
      <span class="ico">${ICON.warn}</span>
      <span><span class="t">${esc(i.title)}</span><br><span class="d">${esc(i.detail)}</span></span>
    </li>`).join('');
}

function sortValue(x: ServiceSummary, key: SortKey, s: Summary): number | string | null {
  switch (key) {
    case 'service': return x.service;
    case 'errorRate': return x.errorRate;
    case 'p95': return x.p95;
    case 'cost': return x.cost;
    case 'errorDelta': return deltas(x, s).err.ratio;
    case 'p95Delta': return deltas(x, s).lat.ratio;
  }
}

function visibleServices(s: Summary): ServiceSummary[] {
  const needle = state.search.trim().toLowerCase();
  let rows = s.services.filter((x) => (!state.status || x.status === state.status) && (!needle || x.service.includes(needle)));
  if (state.sort) {
    const { key, dir } = state.sort;
    rows = [...rows].sort((a, b) => {
      const av = sortValue(a, key, s), bv = sortValue(b, key, s);
      if (av === null && bv === null) return 0;
      if (av === null) return 1; // missing values always last
      if (bv === null) return -1;
      return (typeof av === 'string' ? av.localeCompare(bv as string) : av - (bv as number)) * dir;
    });
  }
  return rows;
}

function renderTable(s: Summary): void {
  const rows = visibleServices(s);
  const color = (st: Status) => (st === 'critical' ? 'var(--bad)' : st === 'warning' ? 'var(--warn)' : 'var(--accent)');

  $<HTMLTableElement>('table').tBodies[0]!.innerHTML = rows.map((x) => {
    const d = deltas(x, s);
    return `<tr data-service="${esc(x.service)}" tabindex="0" aria-label="Open ${esc(x.service)} details">
      <td><div class="svc"><span class="dot ${x.status}" aria-hidden="true"></span>
        <div><b>${esc(x.service)}</b>${x.status !== 'ok' ? `<span class="pill ${x.status}">${x.status}</span>` : ''}<span class="region">${esc(x.region ?? '')}</span></div></div></td>
      <td class="num">${pct(x.errorRate)}</td><td class="num ${d.err.cls}">${d.err.text}</td>
      <td class="num">${ms(x.p95)}</td><td class="num ${d.lat.cls}">${d.lat.text}</td>
      <td class="num">${usd(x.cost)}</td>
      <td>${spark(x.daily.map((p) => p.errorRate), { color: color(x.status), label: `${x.service} daily error rate` })}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="empty">No services match these filters.</td></tr>';

  document.querySelectorAll<HTMLTableCellElement>('#table thead th').forEach((th) => {
    const key = th.querySelector<HTMLElement>('.sort')?.dataset.key;
    if (key && state.sort?.key === key) th.setAttribute('aria-sort', state.sort.dir === 1 ? 'ascending' : 'descending');
    else th.removeAttribute('aria-sort');
  });
  document.querySelectorAll<HTMLButtonElement>('#status-filter button').forEach((b) => {
    b.setAttribute('aria-pressed', String((b.dataset.status ?? '') === state.status));
  });
}

/* ---------- detail drawer ---------- */

let lastFocus: HTMLElement | null = null;
const PAGE_REGIONS = ['.topbar', '.toolbar', 'main'];

function setPageInert(inert: boolean): void {
  for (const sel of PAGE_REGIONS) document.querySelector(sel)?.toggleAttribute('inert', inert);
}

function openDrawer(service: string, from?: HTMLElement | null): void {
  if (!state.selected) lastFocus = from ?? (document.activeElement as HTMLElement | null);
  state.selected = service;
  if (state.summary) renderDrawer(state.summary);
}

function closeDrawer(): void {
  if (!state.selected) return;
  state.selected = null;
  if (state.summary) renderDrawer(state.summary);
  lastFocus?.focus();
}

function renderDrawer(s: Summary): void {
  const drawer = $('drawer');
  const x = state.selected ? s.services.find((v) => v.service === state.selected) : undefined;
  if (state.selected && !x) state.selected = null; // service filtered out of the data

  const open = !!x;
  const wasOpen = drawer.classList.contains('open');
  drawer.classList.toggle('open', open);
  drawer.setAttribute('aria-hidden', String(!open));
  $('backdrop').hidden = !open;
  setPageInert(open);
  if (!x) return;

  const d = deltas(x, s);
  const mine = s.insights.filter((i) => i.service === x.service);
  $('drawer-title').textContent = x.service;
  $('drawer-sub').textContent = `${x.region ?? 'unknown region'} · ${x.status === 'ok' ? 'stable' : x.status}`;
  $('drawer-body').innerHTML = `
    <div class="stats">
      <div class="stat"><div class="label">Error rate</div><div class="v">${pct(x.errorRate)}</div><div class="s"><span class="${d.err.cls}">${d.err.text}</span> vs prior</div></div>
      <div class="stat"><div class="label">p95 (median)</div><div class="v">${ms(x.p95)}</div><div class="s"><span class="${d.lat.cls}">${d.lat.text}</span> vs prior</div></div>
      <div class="stat"><div class="label">Cost</div><div class="v">${usd(x.cost)}</div><div class="s">${compact(x.requests)} requests</div></div>
    </div>
    ${mine.length ? `<ul class="ins">${mine.map((i) => `<li class="${i.severity}"><b>${esc(i.title)}</b><div class="muted small">${esc(i.detail)}</div></li>`).join('')}</ul>` : ''}
    ${(['err', 'p95', 'cost'] as const).map((k) => `<div class="fig"><h3>${{ err: 'Error rate per day', p95: 'p95 latency per day', cost: 'Cost per day' }[k]}${s.window ? `<span class="legend"><i></i>recent ${s.window.days}d</span>` : ''}</h3><div id="dc-${k}"></div></div>`).join('')}`;

  const hl = s.window?.recent ?? [];
  mountLineChart($('dc-err'), { points: x.daily.map((p) => ({ date: p.date, value: p.errorRate })), format: (v) => pct(v, 1), color: 'var(--bad)', label: `${x.service} error rate per day`, highlight: hl });
  mountLineChart($('dc-p95'), { points: x.daily.map((p) => ({ date: p.date, value: p.p95 })), format: (v) => ms(v), color: 'var(--accent)', label: `${x.service} p95 latency per day`, highlight: hl });
  mountLineChart($('dc-cost'), { points: x.daily.map((p) => ({ date: p.date, value: p.cost })), format: (v) => '$' + Math.round(v), color: 'var(--warn)', label: `${x.service} cost per day`, highlight: hl });

  if (!wasOpen) drawer.focus();
}

/* ---------- data quality ---------- */

function renderQuality(meta: Meta): void {
  const n = meta.issues.length;
  $('q-sum').textContent = `Data quality: ${n} note${n === 1 ? '' : 's'} on the raw file`;
  $('q-list').innerHTML = meta.issues.map((i) => `<li><span class="tag">${esc(i.type)}</span><span>${esc(i.message)}</span></li>`).join('');
}

/* ---------- theme ---------- */

function effectiveTheme(): 'light' | 'dark' {
  const set = document.documentElement.dataset.theme;
  if (set === 'light' || set === 'dark') return set;
  return matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

function paintThemeButton(): void {
  const dark = effectiveTheme() === 'dark';
  $('theme').textContent = dark ? '☀' : '☾';
  $('theme').title = dark ? 'Switch to light theme' : 'Switch to dark theme';
}

/* ---------- events ---------- */

function activate(e: Event, selector: string): HTMLElement | null {
  return (e.target as HTMLElement).closest<HTMLElement>(selector);
}

function onKeyActivate(e: KeyboardEvent, selector: string, fn: (el: HTMLElement) => void): void {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = activate(e, selector);
  if (el) { e.preventDefault(); fn(el); }
}

function wire(meta: Meta): void {
  const filters = (): void => { void refresh(); };

  $<HTMLSelectElement>('service').onchange = (e) => { state.service = (e.target as HTMLSelectElement).value; filters(); };
  $<HTMLInputElement>('from').onchange = (e) => { state.from = (e.target as HTMLInputElement).value; filters(); };
  $<HTMLInputElement>('to').onchange = (e) => { state.to = (e.target as HTMLInputElement).value; filters(); };
  $('reset').onclick = () => {
    Object.assign(state, { service: '', from: '', to: '', status: '', search: '', sort: null });
    $<HTMLSelectElement>('service').value = '';
    $<HTMLInputElement>('from').value = '';
    $<HTMLInputElement>('to').value = '';
    $<HTMLInputElement>('search').value = '';
    filters();
  };

  $('presets').onclick = (e) => {
    const b = activate(e, 'button[data-days]');
    if (!b || !meta.to) return;
    const days = Number(b.dataset.days);
    state.from = days ? addDays(meta.to, -(days - 1)) : '';
    state.to = days ? meta.to : '';
    $<HTMLInputElement>('from').value = state.from;
    $<HTMLInputElement>('to').value = state.to;
    filters();
  };

  $('status-filter').onclick = (e) => {
    const b = activate(e, 'button[data-status]');
    if (!b || !state.summary) return;
    state.status = (b.dataset.status ?? '') as Status | '';
    renderTable(state.summary);
  };
  $<HTMLInputElement>('search').oninput = (e) => {
    state.search = (e.target as HTMLInputElement).value;
    if (state.summary) renderTable(state.summary);
  };

  $<HTMLTableElement>('table').tHead!.onclick = (e) => {
    const b = activate(e, 'button.sort');
    if (!b || !state.summary) return;
    const key = b.dataset.key as SortKey;
    const first = key === 'service' ? 1 : -1; // names A→Z first, numbers high→low first
    if (state.sort?.key !== key) state.sort = { key, dir: first };
    else if (state.sort.dir === first) state.sort = { key, dir: (first * -1) as 1 | -1 };
    else state.sort = null; // third click returns to the worst-first default
    renderTable(state.summary);
  };

  const body = $<HTMLTableElement>('table').tBodies[0]!;
  body.onclick = (e) => { const tr = activate(e, 'tr[data-service]'); if (tr) openDrawer(tr.dataset.service!, tr); };
  body.onkeydown = (e) => onKeyActivate(e, 'tr[data-service]', (tr) => openDrawer(tr.dataset.service!, tr));
  $('attention').onclick = (e) => { const li = activate(e, 'li[data-service]'); if (li) openDrawer(li.dataset.service!, li); };
  $('attention').onkeydown = (e) => onKeyActivate(e, 'li[data-service]', (li) => openDrawer(li.dataset.service!, li));

  $('drawer-close').onclick = closeDrawer;
  $('backdrop').onclick = closeDrawer;
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });

  $('theme').onclick = () => {
    const next = effectiveTheme() === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('theme', next); } catch { /* storage unavailable: theme just won't persist */ }
    paintThemeButton();
  };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', paintThemeButton);
}

function showFatal(message: string): void {
  const box = $('error');
  box.textContent = message;
  box.hidden = false;
  $('sub').textContent = 'Unavailable';
}

async function init(): Promise<void> {
  paintThemeButton();
  $('kpis').innerHTML = [1, 2, 3, 4].map(() => '<div class="card"><div class="skeleton" style="height:96px"></div></div>').join('');
  try {
    const meta = state.meta = await api<Meta>('/api/meta');
    $<HTMLSelectElement>('service').insertAdjacentHTML('beforeend', meta.services.map((v) => `<option>${esc(v)}</option>`).join(''));
    for (const id of ['from', 'to']) {
      const input = $<HTMLInputElement>(id);
      if (meta.from) input.min = meta.from;
      if (meta.to) input.max = meta.to;
    }
    renderQuality(meta);
    wire(meta);
  } catch (e) {
    showFatal('Could not load data: ' + (e instanceof Error ? e.message : String(e)));
    return;
  }
  await refresh();
}

void init();
