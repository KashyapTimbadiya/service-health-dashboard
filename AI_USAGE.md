# How I used AI on this

I built this with Claude Code (an AI coding assistant) running in my editor. This note says what it did, what I checked, and where I'd still doubt it.

## What the AI did
- Wrote the first version: data cleaning, analytics, API, tests and UI.
- Later, on my request, moved everything to TypeScript and redesigned the UI (sortable table, detail drawer, hover charts, dark mode).

## What I decided / checked
- The data problems listed in the README were found by looking at the raw file, not assumed. Each has a test, including tests against the real file (241 raw rows -> 239 clean).
- Judgment calls I reviewed and kept: the mislabelled `Payments-API` row is **rejected rather than merged** into another service, negative cost is nulled and not turned into 0, and "getting worse" needs both a ratio and an absolute change.
- I ran `npm test` and `npm run typecheck`, and started the server and hit the API.

## Where it went wrong, and what I'd still check
- An AI-run shell command once mangled the README; I noticed from the output and restored it from git.
- The new UI was type-checked and bundled, but **not covered by automated browser tests**. Look at it in a browser before trusting the layout.
- Thresholds (e.g. error rate 1.5x and +0.3 points) are my judgment, not tuned on more data.
