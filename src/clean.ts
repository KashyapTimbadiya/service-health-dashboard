/**
 * Turns the raw usage file into trustworthy records, and reports everything
 * it had to change. Nothing is dropped silently: every fix lands in `issues`.
 *
 * Rules (each one exists because of something found in the real file):
 *  1. Service names are trimmed + lower-cased ("Payments-API" -> "payments-api").
 *  2. An exact duplicate of (date, service) is dropped (identical numbers).
 *  3. A conflicting (date, service) pair (same key, different numbers) keeps the
 *     first row and rejects the later one; we cannot know which is right.
 *  4. Rows with unusable core fields (bad date, negative/non-numeric
 *     requests or errors, errors > requests) are rejected.
 *  5. Negative / non-numeric cost -> cost set to null (row kept: its traffic is real).
 *  6. Missing / non-positive p95 -> p95 set to null (row kept).
 *  7. Missing days per service are reported, not invented.
 */
import type { Issue, IssueType, UsageRecord } from './types.ts';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function validDate(s: unknown): s is string {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

function sameNumbers(a: UsageRecord, b: UsageRecord): boolean {
  return (['region', 'requests', 'errors', 'p95_ms', 'cost_usd'] as const).every((k) => a[k] === b[k]);
}

export function dayRange(from: string, to: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(from + 'T00:00:00Z'); t <= Date.parse(to + 'T00:00:00Z'); t += 86400000) {
    out.push(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

export function cleanRecords(raw: unknown): { records: UsageRecord[]; issues: Issue[] } {
  const issues: Issue[] = [];
  const note = (type: IssueType, message: string, row: unknown): void => {
    issues.push({ type, message, row });
  };

  if (!Array.isArray(raw)) throw new Error('Expected the data file to contain a JSON array');

  const seen = new Map<string, UsageRecord>(); // "date|service" -> kept record
  const records: UsageRecord[] = [];

  raw.forEach((item: unknown, i: number) => {
    if (!item || typeof item !== 'object') return note('rejected', `Row ${i} is not an object`, { index: i, item });
    const row = item as Record<string, unknown>;
    const ref = { index: i, ...row };

    const service = typeof row.service === 'string' ? row.service.trim().toLowerCase() : '';
    if (!service) return note('rejected', `Row ${i} has no service name`, ref);
    if (service !== row.service) {
      note('normalized', `Service name "${String(row.service)}" normalised to "${service}" (${String(row.date)})`, ref);
    }

    if (!validDate(row.date)) return note('rejected', `Row ${i} (${service}) has invalid date "${String(row.date)}"`, ref);
    const { requests, errors } = row;
    if (!isNum(requests) || requests < 0 || !isNum(errors) || errors < 0 || errors > requests) {
      return note('rejected', `${service} ${row.date}: requests/errors unusable (${String(requests)}/${String(errors)})`, ref);
    }

    const rec: UsageRecord = {
      date: row.date,
      service,
      region: typeof row.region === 'string' ? row.region : null,
      requests,
      errors,
      p95_ms: isNum(row.p95_ms) && row.p95_ms > 0 ? row.p95_ms : null,
      cost_usd: isNum(row.cost_usd) && row.cost_usd >= 0 ? row.cost_usd : null,
    };

    const key = `${rec.date}|${service}`;
    const prior = seen.get(key);
    if (prior) {
      if (sameNumbers(prior, rec)) {
        return note('duplicate', `Exact duplicate row dropped: ${service} ${rec.date}`, ref);
      }
      const hint = service !== row.service
        ? ` Its name was "${String(row.service)}"; it may be a different service that was mislabelled, but we did not guess which.`
        : '';
      return note('conflict', `${service} ${rec.date} appears twice with different numbers; kept the first, rejected this one.${hint}`, ref);
    }

    if (rec.cost_usd === null) {
      note('nulled', `${service} ${rec.date}: cost ${String(row.cost_usd)} is invalid, excluded from cost totals`, ref);
    }
    if (rec.p95_ms === null) {
      note('nulled', `${service} ${rec.date}: p95 missing, excluded from latency figures`, ref);
    }

    seen.set(key, rec);
    records.push(rec);
  });

  // Gaps: any service missing a day inside the overall date span.
  const sortedDates = records.map((r) => r.date).sort();
  if (sortedDates.length) {
    const all = dayRange(sortedDates[0]!, sortedDates[sortedDates.length - 1]!);
    const byService = new Map<string, Set<string>>();
    for (const r of records) {
      if (!byService.has(r.service)) byService.set(r.service, new Set());
      byService.get(r.service)!.add(r.date);
    }
    for (const [service, have] of byService) {
      const missing = all.filter((d) => !have.has(d));
      if (missing.length) note('gap', `${service} has no data for ${missing.join(', ')}`, { service, missing });
    }
  }

  records.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.service < b.service ? -1 : 1));
  return { records, issues };
}
