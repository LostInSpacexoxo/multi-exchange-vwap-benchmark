# VWAP benchmark v0.1.0

## Goal
Provide a Node 20+ ESM library and CLI to evaluate CSV and JSONL fills using public candles and depth from ten Siebly SDKs. Keep every operation keyless and read-only.

## Decisions
- Use explicit spot and linear perpetual symbols, UTC buckets, base quantities and quote fees. Compute VWAP from candle closes weighted by base volume and TWAP from equally spaced closes. Use the first open for arrival and shortfall. Positive signed costs are adverse.
- Share market data across related fills. Distinguish current book snapshots from historical candles, report insufficient depth, and fail clearly on unusable data. Preserve SDK defaults and attribution.
- Use the exchange snapshot time or local book receipt time. Only report contemporaneous mid cost for the same UTC minute. Keep snapshot cost separately for historical fills. Rank gross VWAP costs within a symbol, side and time bucket, including from saved JSON.
- Provide table, Markdown and JSON scorecards, venue comparisons and a deterministic offline replay. Ship only compiled code, examples and public documentation.

## Acceptance criteria
All ten adapters use real public SDK methods. The CLI and library validate input, report per-fill and grouped metrics, and rank comparable venues. Offline examples are reproducible. The packed package installs with working CLI and ESM entry points.

## Test plan
Cover parsing, calculations, aggregation, reporting, CLI and all ten real SDK transports with offline fixtures and mocked responses. Run typecheck, lint, build, offline tests, the live opt-in guard and package verification. Keep real network market tests behind RUN_LIVE_TESTS=1 and out of this run.
