# Service health — morning dashboard

A page an operations lead can open first and, in a couple of minutes, know **which service needs attention and why**.
30 days of usage for 8 services (`data/service-usage.json`).

## Run it: one command

```bash
npm start
```

Then open http://localhost:3000 (`PORT=4000 npm start` to change the port). No `npm install` needed. Requires Node 22.18+ (tested on 26).

Tests: `npm test` (17 tests). Everything is TypeScript with no build step: Node runs the server and tests directly, and the server strips the types from `client/*.ts` when the browser asks for it (no bundler, no framework, no generated JS in the repo).

Only for type-checking: `npm install` once, then `npm run typecheck`.

## What you see

- **Four cards**: services needing attention, error rate, requests and spend, each with a trend vs the prior window and a sparkline.
- **Needs attention**: the page flags on its own what is getting worse, with the evidence. On the supplied data: `search` error rate 0.8% → 2.7% (3.2x) and p95 264 ms → 1102 ms (4.2x). Nothing else trips a threshold.
- **Service table**, worst first by default; sortable, searchable and filterable by status. Click a row (or an alert) to open a detail drawer with daily error-rate, p95 and cost charts (hover for values; the comparison window is shaded).
- **Filters**: 7d / 14d / 30d / All presets, custom dates, service. Light/dark theme toggle. Trends are recomputed for the selected range.
- **Data quality** panel listing every fix below.

## Data problems found, and what I did

| Problem | Where | Handling |
|---|---|---|
| Exact duplicate row | payments-api, 2026-10-12 | Dropped one copy |
| Name in a different case (`Payments-API`) with **web-gateway-sized numbers** (588k requests, 46 ms p95, $147) | 2026-10-19 | Normalised the name, which collided with the real payments-api row for that day, so it is **rejected, not merged**. Merging would have inflated payments traffic ~6x. It is probably web-gateway's missing day, but I did not reassign it on a guess |
| Negative cost (-130.28) | search, 2026-10-09 | Cost set to null, row kept (traffic is real). Excluded from spend totals |
| `p95_ms: null` (x2) | media-resize 10-05, auth-api 10-15 | Kept as null, excluded from latency stats (never treated as 0) |
| Missing day | web-gateway, 2026-10-19 | Reported, not invented |

241 raw rows → 239 clean rows. Every fix is returned by `/api/meta` and shown on the page.

## Decisions worth knowing

- **Error rate is sum(errors)/sum(requests)**, not an average of daily rates, so busy days weigh correctly.
- **p95 can't be summed**, so per-service p95 is the *median of daily p95s*. I deliberately show no overall p95.
- **"Getting worse"** = recent window vs the window before it (7 days, or half the range if shorter; needs ≥3). It must clear both a ratio and an absolute floor (e.g. error rate ≥1.5x *and* ≥0.3 percentage points), so a tiny service going 0.01% → 0.03% doesn't raise an alarm. Thresholds live in `T` in `src/analytics.js`.
- Cost trends compare cost per service-day, so a missing day doesn't look like a saving.

See also: [PLAN.md](PLAN.md) (requirements and plan) and [AI_USAGE.md](AI_USAGE.md) (how AI was used).

## Layout

```
src/types.ts       types shared by server and browser
src/clean.ts       validation + normalisation, returns {records, issues}
src/analytics.ts   pure summarize(records, {from,to,service})
src/server.ts      node:http, /api/meta, /api/summary, static files
client/            browser TypeScript (format, charts, main), served as modules
public/            index.html + style.css
test/              node:test, includes tests against the real file
```

## Not done / what I'd change

- I'd move the "worse" thresholds from fixed constants to per-service baselines (e.g. z-score against the service's own 30-day noise); reports has a naturally high error rate and search a spiky p95, and one global rule treats them the same.
- No automated browser tests: the UI is type-checked and bundled, and the API and analytics are tested, but nobody has clicked through it in CI.
