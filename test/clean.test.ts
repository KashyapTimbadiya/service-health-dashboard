import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanRecords } from '../src/clean.ts';
import type { Issue } from '../src/types.ts';

const row = (o: Record<string, unknown> = {}) => ({
  date: '2026-10-01', service: 'a', region: 'r', requests: 1000, errors: 10, p95_ms: 100, cost_usd: 5, ...o,
});
const types = (issues: Issue[]) => issues.map((i) => i.type);

test('drops an exact duplicate, keeps one', () => {
  const { records, issues } = cleanRecords([row(), row()]);
  assert.equal(records.length, 1);
  assert.deepEqual(types(issues), ['duplicate']);
});

test('normalises service-name case', () => {
  const { records, issues } = cleanRecords([row({ service: ' Payments-API ' })]);
  assert.equal(records[0].service, 'payments-api');
  assert.deepEqual(types(issues), ['normalized']);
});

test('case variant colliding with a different row is rejected, not merged', () => {
  const { records, issues } = cleanRecords([
    row({ service: 'payments-api', requests: 90000 }),
    row({ service: 'Payments-API', requests: 588000 }),
  ]);
  assert.equal(records.length, 1);
  assert.equal(records[0].requests, 90000);
  assert.ok(types(issues).includes('conflict'));
});

test('negative cost is nulled but the traffic row is kept', () => {
  const { records, issues } = cleanRecords([row({ cost_usd: -130.28 })]);
  assert.equal(records.length, 1);
  assert.equal(records[0].cost_usd, null);
  assert.equal(records[0].requests, 1000);
  assert.deepEqual(types(issues), ['nulled']);
});

test('null p95 stays null (not coerced to 0)', () => {
  const { records } = cleanRecords([row({ p95_ms: null })]);
  assert.equal(records[0].p95_ms, null);
});

test('rejects bad dates and impossible counts', () => {
  const { records, issues } = cleanRecords([
    row({ date: '2026-02-31' }),
    row({ date: 'yesterday', service: 'b' }),
    row({ errors: 2000, service: 'c' }),
    row({ requests: -5, service: 'd' }),
  ]);
  assert.equal(records.length, 0);
  assert.equal(issues.filter((i) => i.type === 'rejected').length, 4);
});

test('reports a missing day instead of inventing one', () => {
  const { records, issues } = cleanRecords([
    row({ date: '2026-10-01' }), row({ date: '2026-10-03' }),
    row({ date: '2026-10-01', service: 'b' }), row({ date: '2026-10-02', service: 'b' }), row({ date: '2026-10-03', service: 'b' }),
  ]);
  assert.equal(records.length, 5);
  const gap = issues.find((i) => i.type === 'gap');
  assert.match(gap?.message ?? "", /a has no data for 2026-10-02/);
});

test('throws on a non-array file', () => {
  assert.throws(() => cleanRecords({ nope: 1 }));
});

test('rejects non-object rows without crashing', () => {
  const { records, issues } = cleanRecords([null, 'x', 5]);
  assert.equal(records.length, 0);
  assert.equal(issues.length, 3);
});

test('real data file: 241 raw rows -> 239 clean, search is intact', () => {
  const raw = JSON.parse(fs.readFileSync(new URL('../data/service-usage.json', import.meta.url), 'utf8')) as unknown[];
  const { records, issues } = cleanRecords(raw);
  assert.equal(raw.length, 241);
  assert.equal(records.length, 239);
  assert.equal(records.filter((r) => r.service === 'payments-api').length, 30);
  assert.ok(records.every((r) => r.cost_usd === null || r.cost_usd >= 0));
  assert.ok(types(issues).includes('duplicate') && types(issues).includes('conflict'));
});
