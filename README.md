# multi-exchange-vwap-benchmark · v0.1.0

Install from GitHub with Node.js 20+ and npm. Git installs build the TypeScript sources during `prepare`.

```sh
npm install github:LostInSpacexoxo/multi-exchange-vwap-benchmark#codex/multi-exchange-vwap-benchmark
npx vwap-benchmark --help
npx vwap-benchmark exchanges
```

For a local checkout, run `npm install` and use `node dist/cli.js` in place of `npx vwap-benchmark`. Once published, the registry install is `npm install multi-exchange-vwap-benchmark@0.1.0`.

Analyze CSV or JSONL fills against public one-minute candles and L2 depth. The CLI and ESM library require no keys, make no trading calls and collect no telemetry. Only market identifiers, time ranges and public request options go to venues. Prices, sizes, fees and order IDs stay local. Save reports with shell redirection.

## Offline example

After installation, run these commands without a network connection. The bundled CSV and market snapshots are synthetic. From a checkout use `examples/fills.csv` and `node dist/cli.js`.

```sh
fills=node_modules/multi-exchange-vwap-benchmark/examples/fills.csv
npx --offline vwap-benchmark benchmark --offline --fills "$fills" --interval 5m
npx --offline vwap-benchmark benchmark --offline --fills "$fills" --interval 5m --format markdown > scorecard.md
npx --offline vwap-benchmark benchmark --offline --fills "$fills" --interval 5m --format json > scorecard.json
npx --offline vwap-benchmark compare --scorecard scorecard.json
```

The first command after setting `fills` prints

```text
Bucket UTC        Venue    Symbol    Side  N  VWAP   TWAP  Mid   IS     Net    Depth  Part %
2025-01-01T00:00  binance  BTC/USDT  buy   2  0.84   2.11  2.11  4.21   1.84   0.70   3.00
2025-01-01T00:00  bybit    BTC/USDT  buy   1  -1.26  0.00  0.00  2.11   -0.26  0.70   3.00
2025-01-01T00:00  bybit    BTC/USDT  sell  1  2.32   1.05  1.05  -1.05  —      0.53   1.00
Costs in bps (+ adverse). IS = shortfall. Depth uses snapshot mid. Part % = participation.
```

The saved comparison prints

```text
Rank  Bucket UTC        Venue    Symbol    Side  N  VWAP   TWAP  Mid   IS     Net    Depth  Part %
1     2025-01-01T00:00  bybit    BTC/USDT  buy   1  -1.26  0.00  0.00  2.11   -0.26  0.70   3.00
2     2025-01-01T00:00  binance  BTC/USDT  buy   2  0.84   2.11  2.11  4.21   1.84   0.70   3.00
1     2025-01-01T00:00  bybit    BTC/USDT  sell  1  2.32   1.05  1.05  -1.05  —      0.53   1.00
Costs in bps (+ adverse). IS = shortfall. Depth uses snapshot mid. Part % = participation.
```

The two Binance buys total 0.3 BTC at 95,020 USDT. The five closes average 95,000 by time and 95,012 by volume. The 8 USDT gap to VWAP costs 0.84 bps before fees. The Bybit buy beats its venue VWAP by 1.26 bps. The sell has its own ranking.

## Live analysis

Use recent fills from markets listed on their respective exchanges. The CLI validates the entire file before fetching data. `--exchanges` filters rows by venue and accepts a comma-separated list or repeated flags. `compare` ranks observed groups by gross VWAP cost, lowest first, within each symbol, side and UTC bucket. Exchange ID breaks ties. It can reuse a saved benchmark JSON file without fetching new data.

```sh
npx vwap-benchmark benchmark --fills fills.csv --exchanges gateio,kucoin --interval 1m --format table
npx vwap-benchmark benchmark --fills fills.jsonl --interval 15m --format markdown > report.md
npx vwap-benchmark benchmark --fills fills.csv --interval 5m --format json > report.json
npx vwap-benchmark compare --scorecard report.json --format markdown > venues.md
npx vwap-benchmark compare --fills fills.csv --interval 5m
```

### Input

CSV needs a header. JSONL takes one object per nonempty line with the same fields.

```csv
timestamp,exchange,symbol,side,price,quantity,fee,orderId
2025-01-01T00:01:10Z,binance,BTC/USDT,buy,95010,0.2,1.9,A
```

```json
{"timestamp":1735689670000,"exchange":"bybit","symbol":"BTC/USDT-PERP","side":"sell","price":95010,"quantity":0.2}
```

- Use an ISO timestamp with seconds and explicit timezone, or Unix seconds (10 digits) or milliseconds (13 digits). Reports use UTC.
- Use the exchange IDs below. `Gate.io` also works. Side is `buy` or `sell`. Price and base-asset quantity must be positive finite decimals.
- Use `BASE/QUOTE` for spot and `BASE/QUOTE-PERP` for a linear perpetual. Examples of accepted variants include `BTCUSDT`, `BTC-USD`, `BTC_USDT`, `BTC-USDT-SWAP` and `BTC/USDT:USDT`. Keep spot and perpetual fills separate. There is no inverse contract support or quote-currency conversion.
- Optional `fee` is the total quote amount, negative for a rebate. Optional `orderId` or `order_id` is retained in JSON. Use strings for long identifiers. Keep scorecards private if the input is sensitive.

## Calculation guide

- **Window** — `--interval` sets the UTC bucket width (`1m` default, `5m`, `15m`, `30m`, `1h`). A fill at 12:07 UTC in a five-minute bucket uses 12:05 inclusive through 12:10 exclusive. Fills on the same venue and symbol in a bucket share the candle series and book. Groups split by side, use the quantity-weighted fill price and walk the total quantity once.
- **Arrival, VWAP and TWAP** — arrival is the first available open. VWAP is the sum of close × base volume divided by total base volume. TWAP is the arithmetic mean of available one-minute closes. With one bar the two averages coincide. The benchmark includes prices after a fill within its bucket and can change until the bucket closes. Sparse series use the returned bars only. Check `candleCount` and `volume` in JSON. Empty and zero-volume windows fail.
- **Signed costs** — for reference price R, compute 10,000 × sign × (execution price − R) / R. Sign is +1 for buys and −1 for sells. Positive is adverse. The table shows costs against VWAP, TWAP and mid. Implementation shortfall (IS) uses arrival. JSON also includes shortfall in quote units before fees. Net adds 10,000 × fee / (quantity × VWAP) to VWAP cost. Missing fees contribute zero in mixed groups. Net is unavailable if no fee is reported.
- **Mid and depth** — public L2 is a snapshot taken during the run. Mid averages the best bid and ask. `slippageMidBps` uses that proxy only if the book and every fill in the row share a UTC minute. This does not establish the exact mid at execution. JSON always includes `bookTime` (exchange time or local observation time) and `snapshotSlippageBps`. Depth walks asks upwards for buys and bids downwards for sells. It reports the size-weighted price and signed cost against snapshot mid, excluding fees. Insufficient displayed size yields null. No extrapolation or orders.
- **Participation** — 100 × base quantity / base candle volume. Incomplete windows and small volumes can inflate this value. JSON keeps unrounded JavaScript numbers. The table rounds costs to two decimals. A dash means unavailable.

## ESM library

```js
import { readFile } from "node:fs/promises";
import { benchmark, compare, formatScorecard, parseFills } from "multi-exchange-vwap-benchmark";

const fills = parseFills(await readFile("fills.csv", "utf8"), "csv");
const card = await benchmark(fills, { interval: "5m" });
console.log(formatScorecard(card, "markdown"));
console.log(compare(card));
```

`benchmark` defaults to the exported `liveMarket` provider. For replay, pass an async `provider({ exchange, symbol, start, end })` returning a `Market` with `candles` and `book` as in [examples/market.json](examples/market.json). All provider timestamps are milliseconds. Candles use one-minute open times. Book levels are [price, base size] pairs. A missing market, failed public request or unusable window stops the run with venue and bucket context. Check pair availability, geographic access, rate limits and data retention before retrying.

## Siebly exchange SDKs

The Siebly SDKs provide typed requests, venue-specific response types, signing helpers for authenticated applications and reconnect handling for streaming clients. This tool uses only their public REST market data methods. SDK broker, referral and channel settings are left intact.

| ID | npm | GitHub | Candle and L2 notes |
| --- | --- | --- | --- |
| gateio | [gateio-api](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) | Spot and USDT futures. Contract multiplier converts futures volume and depth. |
| kucoin | [kucoin-api](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) | Spot and linear futures, depth 100. BTC futures map to XBT. |
| coinbase | [coinbase-api](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) | Advanced public products and pricebook. Use USD for INTX perpetuals. |
| hyperliquid | [@siebly/hyperliquid-api](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) | Public info snapshots. Use native spot token names and USDC for perpetuals. See [market naming](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint). |
| kraken | [@siebly/kraken-api](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) | Spot OHLC and depth, USD linear futures trade candles and order book. See [history limits](https://docs.kraken.com/exchange/guides/general/historical-data). |
| htx | [@siebly/htx-api](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) | Latest 2,000 spot minutes at most, USDT swaps, step0 depth. |
| binance | [binance](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) | Spot and USD-M klines and depth. |
| bybit | [bybit-api](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) | V5 spot and linear klines and order book. |
| okx | [okx-api](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) | Spot and linear swap history and books. Uses base-denominated contract value. |
| bitget | [bitget-api](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) | V3 spot and linear candles and [order book](https://www.bitget.com/legacy-docs/uta/public/OrderBook). |

**Hyperliquid disclosure.** The [SDK](https://github.com/sieblyio/hyperliquid-api#referral--builder-codes-4-fee-discount) documents the `SIEBLY` referral code and a 0.1% builder-fee approval limit for trading. Public market reads here submit no trading or approval actions and incur no builder fee.

## Development

```sh
npm ci
npm run typecheck
npm run lint
npm test
npm run build
npm run verify:package
```

The offline suite mocks HTTP beneath the actual SDKs. Package verification uses npm, tar and a temporary directory to check the archive, installed CLI, offline replay and ESM exports. The separate `RUN_LIVE_TESTS=1 npm run test:live` command requests public data from all ten venues and scores synthetic fills. Without explicit opt-in it exits nonzero. No credentials are needed.

[MIT license](LICENSE)
