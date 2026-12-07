/**
 * Pure functions: cleaned records in, decision-ready numbers out.
 * "Recent" vs "prior" compares the last k days of the selected range with the
 * k days before it (k = 7, or half the range if shorter). Needs k >= 3.
 */
import type { Aggregate, Insight, Query, ServiceSummary, Status, Summary, UsageRecord } from './types.ts';

const MIN_WINDOW = 3;
const MAX_WINDOW = 7;

// Thresholds for "getting worse". Relative AND absolute, so tiny numbers don't cry wolf.
export const T = {
  errorRatio: 1.5, errorAbs: 0.003, errorHigh: 0.02, // 0.3 percentage points; 2% = high
  p95Ratio: 1.3, p95Abs: 50,                          // ms
  costRatio: 1.25, costAbs: 5,                        // USD per day
} as const;

const sum = (a: number[]): number => a.reduce((s, x) => s + x, 0);

export function median(a: number[]): number | null {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export function aggregate(rows: UsageRecord[]): Aggregate {
  const requests = sum(rows.map((r) => r.requests));
  const errors = sum(rows.map((r) => r.errors));
  const costs = rows.flatMap((r) => (r.cost_usd === null ? [] : [r]));
  const latencies = rows.flatMap((r) => (r.p95_ms === null ? [] : [r.p95_ms]));
  const totalCost = sum(costs.map((r) => r.cost_usd!));
  return {
    requests,
    errors,
    errorRate: requests ? errors / requests : null,
    p95: median(latencies),
    cost: costs.length ? totalCost : null,
    // cost per service-day, so windows with a missing day stay comparable
    costPerDay: costs.length ? totalCost / costs.length : null,
    costDays: new Set(costs.map((r) => r.date)).size,
  };
}

export function filterRecords(records: UsageRecord[], { from, to, service }: Query = {}): UsageRecord[] {
  return records.filter(
    (r) => (!from || r.date >= from) && (!to || r.date <= to) && (!service || r.service === service),
  );
}

const pctChange = (now: number, before: number): number => (now - before) / before;

function insightsFor(service: string, recent: Aggregate, prior: Aggregate): Insight[] {
  const out: Insight[] = [];
  const pct = (x: number) => (x * 100).toFixed(1) + '%';

  if (recent.errorRate !== null && prior.errorRate !== null) {
    const worse = recent.errorRate >= prior.errorRate * T.errorRatio && recent.errorRate - prior.errorRate >= T.errorAbs;
    if (worse) {
      out.push({
        service, metric: 'errors',
        severity: recent.errorRate >= T.errorHigh ? 'high' : 'medium',
        title: `${service}: error rate up ${(recent.errorRate / prior.errorRate).toFixed(1)}x`,
        detail: `${pct(prior.errorRate)} → ${pct(recent.errorRate)} (recent vs prior window)`,
      });
    }
  }
  if (recent.p95 !== null && prior.p95 !== null) {
    if (recent.p95 >= prior.p95 * T.p95Ratio && recent.p95 - prior.p95 >= T.p95Abs) {
      out.push({
        service, metric: 'latency',
        severity: recent.p95 >= prior.p95 * 2 ? 'high' : 'medium',
        title: `${service}: p95 latency up ${(recent.p95 / prior.p95).toFixed(1)}x`,
        detail: `median p95 ${Math.round(prior.p95)} ms → ${Math.round(recent.p95)} ms`,
      });
    }
  }
  if (recent.costPerDay !== null && prior.costPerDay !== null) {
    if (recent.costPerDay >= prior.costPerDay * T.costRatio && recent.costPerDay - prior.costPerDay >= T.costAbs) {
      out.push({
        service, metric: 'cost',
        severity: 'medium',
        title: `${service}: daily cost up ${Math.round(pctChange(recent.costPerDay, prior.costPerDay) * 100)}%`,
        detail: `$${prior.costPerDay.toFixed(0)}/day → $${recent.costPerDay.toFixed(0)}/day`,
      });
    }
  }
  return out;
}

export function summarize(records: UsageRecord[], query: Query = {}): Summary {
  const rows = filterRecords(records, query);
  const dates = [...new Set(rows.map((r) => r.date))].sort();
  const k = Math.min(MAX_WINDOW, dates.length >> 1);
  const hasTrend = k >= MIN_WINDOW;
  const recentDates = new Set(hasTrend ? dates.slice(-k) : []);
  const priorDates = new Set(hasTrend ? dates.slice(-2 * k, -k) : []);

  const names = [...new Set(rows.map((r) => r.service))];
  const insights: Insight[] = [];
  const services: ServiceSummary[] = names.map((service) => {
    const mine = rows.filter((r) => r.service === service);
    const total = aggregate(mine);
    const recent = hasTrend ? aggregate(mine.filter((r) => recentDates.has(r.date))) : null;
    const prior = hasTrend ? aggregate(mine.filter((r) => priorDates.has(r.date))) : null;
    const found = recent && prior ? insightsFor(service, recent, prior) : [];
    insights.push(...found);
    const status: Status = found.some((i) => i.severity === 'high') ? 'critical' : found.length ? 'warning' : 'ok';
    return {
      service,
      region: mine[mine.length - 1]!.region,
      ...total,
      recent, prior, status,
      daily: mine.map((r) => ({
        date: r.date,
        errorRate: r.requests ? r.errors / r.requests : null,
        p95: r.p95_ms,
        cost: r.cost_usd,
        requests: r.requests,
      })),
    };
  });

  const order: Record<Status, number> = { critical: 0, warning: 1, ok: 2 };
  services.sort((a, b) => order[a.status] - order[b.status] || (b.errorRate ?? 0) - (a.errorRate ?? 0));
  insights.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'high' ? -1 : 1));

  return {
    range: { from: dates[0] ?? null, to: dates[dates.length - 1] ?? null, days: dates.length },
    window: hasTrend ? { days: k, recent: [...recentDates].sort(), prior: [...priorDates].sort() } : null,
    totals: {
      ...aggregate(rows),
      recent: hasTrend ? aggregate(rows.filter((r) => recentDates.has(r.date))) : null,
      prior: hasTrend ? aggregate(rows.filter((r) => priorDates.has(r.date))) : null,
    },
    attention: services.filter((s) => s.status !== 'ok').length,
    services,
    insights,
  };
}
