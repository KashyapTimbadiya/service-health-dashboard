import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { summarize } from '../src/analytics.ts';
import { cleanRecords } from '../src/clean.ts';
import type { UsageRecord } from '../src/types.ts';

function series(service: string, days: number, f: (i: number) => Partial<UsageRecord>): UsageRecord[] {
  return Array.from({ length: days }, (_, i) => ({
    date: `2026-10-${String(i + 1).padStart(2, '0')}`, service, region: 'r',
    requests: 10000, errors: 100, p95_ms: 100, cost_usd: 50, ...f(i),
  }));
}

test('error rate is weighted (sum/sum), not an average of daily rates', () => {
  const recs = [
    { date: '2026-10-01', service: 'a', region: 'r', requests: 100, errors: 50, p95_ms: 1, cost_usd: 1 },
    { date: '2026-10-02', service: 'a', region: 'r', requests: 900, errors: 0, p95_ms: 1, cost_usd: 1 },
  ];
  assert.equal(summarize(recs).services[0].errorRate, 0.05);
});

test('flags a service whose recent errors and latency jumped, leaves a stable one alone', () => {
  const recs = [
    ...series('bad', 20, (i) => (i >= 13 ? { errors: 500, p95_ms: 400 } : {})),
    ...series('fine', 20, () => ({})),
  ];
  const s = summarize(recs);
  const bad = s.services.find((x) => x.service === 'bad');
  const fine = s.services.find((x) => x.service === 'fine');
  assert.equal(bad?.status, 'critical');
  assert.equal(fine?.status, 'ok');
  assert.equal(s.services[0].service, 'bad'); // worst first
  assert.ok(s.insights.some((i) => i.metric === 'errors' && i.service === 'bad'));
  assert.ok(s.insights.some((i) => i.metric === 'latency' && i.service === 'bad'));
  assert.equal(s.attention, 1);
});

test('does not flag tiny absolute changes even if the ratio is large', () => {
  // 0.01% -> 0.03%: 3x, but only 0.02 percentage points
  const tiny = series('b', 20, (i) => ({ errors: i >= 13 ? 3 : 1 }));
  assert.equal(summarize(tiny).services[0].status, 'ok');
  // 1.0% -> 1.6%: 1.6x and +0.6pp, a genuine (medium) warning
  const real = series('a', 20, (i) => ({ errors: i >= 13 ? 160 : 100 }));
  assert.equal(summarize(real).services[0].status, 'warning');
});

test('null cost and p95 are skipped, never counted as zero', () => {
  const recs = series('a', 4, (i) => (i === 0 ? { cost_usd: null, p95_ms: null } : {}));
  const a = summarize(recs).services[0];
  assert.equal(a.cost, 150);
  assert.equal(a.p95, 100);
});

test('no trend claims when the range is too short', () => {
  const s = summarize(series('a', 5, () => ({})));
  assert.equal(s.window, null);
  assert.equal(s.insights.length, 0);
});

test('service and date filters apply', () => {
  const recs = [...series('a', 10, () => ({})), ...series('b', 10, () => ({}))];
  const s = summarize(recs, { service: 'a', from: '2026-10-03', to: '2026-10-06' });
  assert.equal(s.services.length, 1);
  assert.equal(s.range.days, 4);
});

test('real data: search is flagged critical, nothing else is', () => {
  const raw: unknown = JSON.parse(fs.readFileSync(new URL('../data/service-usage.json', import.meta.url), 'utf8'));
  const { records } = cleanRecords(raw);
  const s = summarize(records);
  const flagged = s.services.filter((x) => x.status !== 'ok').map((x) => x.service);
  assert.deepEqual(flagged, ['search']);
  assert.equal(s.services[0]!.status, 'critical');
});
