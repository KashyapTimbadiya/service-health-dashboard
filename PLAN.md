# Requirements and plan (short)

**User:** an operations lead who opens this first thing in the morning.
**Goal:** in about two minutes, know which service needs attention and why.

## Requirements
1. Runs with one command; no setup beyond `npm install`.
2. Handles the dirty data honestly: nothing dropped silently, nothing invented.
3. Flags what is getting worse by itself, with the evidence.
4. Lets the user drill into one service and filter by date range.
5. A couple of tests, including against the real data file.

## Plan
1. Inspect the raw file and list its problems (duplicate, case-mismatched name, negative cost, null p95, missing day).
2. `clean.ts`: fix or reject each one and record every change.
3. `analytics.ts`: recent-vs-prior comparison with relative and absolute thresholds.
4. `server.ts`: `/api/meta` and `/api/summary`.
5. Browser UI: headline cards, "needs attention", service table, detail drawer.
6. Tests, then README with decisions and what I'd change.

## Out of scope
Real-time data, auth, alerting, per-service baselines (see README "what I'd change").
