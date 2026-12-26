import assert from "node:assert/strict";
import { benchmark, minute } from "../src/benchmark.js";
import { type Exchange, exchanges } from "../src/fills.js";

if (process.env.RUN_LIVE_TESTS !== "1") {
  console.error("Set RUN_LIVE_TESTS=1 to contact all ten public exchange APIs.");
  process.exit(1);
}
const { liveMarket } = await import("../src/adapters.js");
const start = Math.floor(Date.now() / minute) * minute - 3 * minute;
for (const exchange of Object.keys(exchanges) as Exchange[]) {
  const symbol =
    exchange === "hyperliquid"
      ? "BTC/USDC-PERP"
      : exchange === "coinbase" || exchange === "kraken"
        ? "BTC/USD"
        : "BTC/USDT";
  try {
    const market = await liveMarket({ exchange, symbol, start, end: start + minute });
    const bar = market.candles[0];
    assert.ok(bar, "no recent candle");
    const card = await benchmark(
      [
        {
          exchange,
          symbol,
          side: "buy",
          timestamp: start + 30000,
          price: bar.close,
          quantity: 0.00001,
        },
      ],
      { provider: async () => market },
    );
    const result = card.fills[0];
    assert.ok(result && result.mid > 0 && result.volume > 0 && result.depthPrice !== null);
    assert.ok(Math.abs(result.slippageVwapBps) < 1e-8);
    console.log(exchange, symbol, "VWAP", result.vwap, "book", result.bookTime, "mid", result.mid);
  } catch (error) {
    console.error(
      exchange,
      symbol,
      error instanceof Error ? error.message : "public SDK request failed",
    );
    process.exitCode = 1;
  }
}
