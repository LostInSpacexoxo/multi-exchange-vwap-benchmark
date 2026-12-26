import assert from "node:assert/strict";
import test from "node:test";
import { benchmark, compare, type Market } from "../src/benchmark.js";
import type { Fill } from "../src/fills.js";

const t = Date.parse("2025-01-01T00:00:00Z");
const fill: Fill = {
  timestamp: t,
  exchange: "binance",
  symbol: "ETH/USDT",
  side: "buy",
  quantity: 2,
  price: 106,
  fee: 2,
};
const market: Market = {
  candles: [
    { time: t + 60000, open: 90, high: 110, low: 90, close: 110, volume: 3 },
    { time: t, open: 100, high: 105, low: 80, close: 90, volume: 1 },
  ],
  book: {
    time: t + 3000,
    bids: [
      [98, 2],
      [99, 1],
    ],
    asks: [
      [103, 2],
      [101, 1],
    ],
  },
};
const provider = async () => market;
test("sorted minute closes determine VWAP, TWAP and arrival, grouped fills walk combined size", async () => {
  const { fills, groups } = await benchmark(
    [fill, { ...fill, price: 103, quantity: 1, fee: 0 }, { ...fill, side: "sell" }],
    { provider, interval: "5m" },
  );
  const [buy, , sell] = fills;
  assert.ok(buy && sell);
  assert.equal(buy.vwap, 105);
  assert.equal(buy.twap, 100);
  assert.equal(buy.arrival, 100);
  assert.equal(buy.slippageVwapBps, (1 / 105) * 10000);
  assert.equal(buy.netSlippageBps, (2 / 105) * 10000);
  assert.equal(buy.slippageTwapBps, 600);
  assert.equal(buy.slippageMidBps, 600);
  assert.equal(buy.shortfallBps, 600);
  assert.equal(buy.shortfallQuote, 12);
  assert.equal(sell.shortfallBps, -600);
  assert.equal(sell.netSlippageBps, 0);
  assert.equal(sell.slippageTwapBps, -600);
  assert.equal(sell.slippageMidBps, -600);
  assert.equal(buy.depthPrice, 102);
  assert.equal(buy.depthCostBps, 200);
  assert.equal(sell.depthPrice, 98.5);
  assert.equal(sell.depthCostBps, 150);
  assert.equal(buy.participationPct, 50);
  assert.equal(groups.length, 2);
  assert.equal(groups[0]?.executionPrice, 105);
  assert.equal(groups[0]?.participationPct, 75);
  assert.equal(groups[0]?.depthPrice, 307 / 3);
  assert.equal(groups[0]?.netSlippageBps, (2 / 3 / 105) * 10000);
  assert.equal(groups[0]?.candleCount, 2);
});
test("separates venues, symbols, sides and UTC buckets and reuses a snapshot within a window", async () => {
  let calls = 0;
  const card = await benchmark(
    [
      fill,
      { ...fill, side: "sell" },
      { ...fill, exchange: "bybit", price: 99 },
      { ...fill, symbol: "BTC/USDT" },
      { ...fill, timestamp: t + 60000 },
    ],
    {
      provider: async () => {
        calls++;
        return market;
      },
    },
  );
  assert.equal(calls, 4);
  assert.equal(card.groups.length, 5);
  assert.equal(card.fills[0]?.vwap, 90);
  assert.equal(card.fills.at(-1)?.vwap, 110);
  assert.equal(card.fills.at(-1)?.slippageMidBps, null);
  const ranked = compare(card);
  assert.equal(ranked.filter((x) => x.rank === 1).length, 4);
  assert.equal(ranked.find((x) => x.rank === 2)?.exchange, "binance");
});
test("insufficient liquidity and missing fees are explicit", async () => {
  const {
    fills: [result],
  } = await benchmark([{ ...fill, quantity: 4, fee: undefined }], { provider });
  assert.equal(result?.depthPrice, null);
  assert.equal(result?.depthCostBps, null);
  assert.equal(result?.netSlippageBps, null);
});
test("reject empty, zero volume, duplicate bars, crossed and invalid levels", async () => {
  const bar = market.candles[1];
  assert.ok(bar);
  for (const candles of [[], [{ ...bar, volume: 0 }], [bar, bar], [{ ...bar, volume: -1 }]]) {
    await assert.rejects(
      benchmark([fill], { provider: async () => ({ ...market, candles }) }),
      /binance.*(volume|candle)/i,
    );
  }
  for (const asks of [[[98, 1]], [], [[101, 0]]]) {
    await assert.rejects(
      benchmark([fill], {
        provider: async () => ({
          ...market,
          book: { ...market.book, asks: asks as [number, number][] },
        }),
      }),
      /book|size/,
    );
  }
});
test("snapshot slippage stays available when fill and book minutes differ", async () => {
  const card = await benchmark([{ ...fill, side: "sell", timestamp: t + 60000, fee: -2 }], {
    provider,
  });
  const row = card.fills[0];
  assert.ok(row);
  assert.equal(row.slippageMidBps, null);
  assert.equal(row.snapshotSlippageBps, -600);
  assert.equal(row.netSlippageBps, (3 / 110) * 10000);
});
test("reject non-numeric book levels from untyped providers", async () => {
  const data = JSON.parse(JSON.stringify(market));
  data.book.asks[1][0] = "101";
  await assert.rejects(benchmark([fill], { provider: async () => data }), /book/);
});
