import { type Exchange, type Fill, normalizeFill, type Side } from "./fills.js";

export const intervals = { "1m": 1, "5m": 5, "15m": 15, "30m": 30, "1h": 60 } as const;
export type Interval = keyof typeof intervals;
export const minute = 60000;
export interface Window {
  exchange: Exchange;
  symbol: string;
  start: number;
  end: number;
}
export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}
export type Level = [price: number, size: number];
export interface Book {
  time: number;
  bids: Level[];
  asks: Level[];
}
export interface Market {
  candles: Candle[];
  book: Book;
}
export type Provider = (window: Window) => Promise<Market>;
export interface Options {
  interval?: Interval;
  provider?: Provider;
  exchanges?: Exchange[];
}

function prices({ candles, book }: Market, { start, end }: Window) {
  const bars = candles
    .filter((x) => x.time >= start && x.time < end)
    .sort((a, b) => a.time - b.time);
  const first = bars[0];
  if (!first) throw Error("no candles in window");
  let volume = 0,
    weighted = 0,
    total = 0;
  for (const [i, c] of bars.entries()) {
    if (c.time % minute || bars[i - 1]?.time === c.time)
      throw Error("duplicate or misaligned candle");
    if (
      ![c.open, c.high, c.low, c.close].every((n) => Number.isFinite(n) && n > 0) ||
      c.low > Math.min(c.open, c.close) ||
      c.high < Math.max(c.open, c.close)
    )
      throw Error("invalid candle prices");
    if (!Number.isFinite(c.volume) || c.volume < 0) throw Error("invalid candle volume");
    volume += c.volume;
    weighted += c.close * c.volume;
    total += c.close;
  }
  if (!volume) throw Error("zero candle volume");
  if (!Number.isSafeInteger(book.time)) throw Error("invalid book timestamp");
  for (const [price, size] of [...book.bids, ...book.asks]) {
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(size) || size <= 0)
      throw Error("invalid book price or size");
  }
  const bids = [...book.bids].sort((a, b) => b[0] - a[0]);
  const asks = [...book.asks].sort((a, b) => a[0] - b[0]);
  const bid = bids[0]?.[0],
    ask = asks[0]?.[0];
  if (!bid || !ask || bid >= ask) throw Error("empty or crossed book");
  return {
    bids,
    asks,
    metrics: {
      arrival: first.open,
      vwap: weighted / volume,
      twap: total / bars.length,
      candleCount: bars.length,
      volume,
      mid: (ask + bid) / 2,
      bookTime: new Date(book.time).toISOString(),
    },
  };
}

function walk(levels: Level[], quantity: number) {
  let remaining = quantity,
    cost = 0;
  for (const [price, size] of levels) {
    const used = Math.min(remaining, size);
    cost += used * price;
    remaining -= used;
    if (remaining <= Number.EPSILON * quantity * levels.length) return cost / quantity;
  }
  return null;
}

function measure(fills: Fill[], side: Side, { metrics, bids, asks }: ReturnType<typeof prices>) {
  const quantity = fills.reduce((sum, f) => sum + f.quantity, 0);
  const executionPrice =
    fills.length === 1 && fills[0]
      ? fills[0].price
      : fills.reduce((sum, f) => sum + f.quantity * f.price, 0) / quantity;
  const fee = fills.some((f) => f.fee !== undefined)
    ? fills.reduce((sum, f) => sum + (f.fee ?? 0), 0)
    : null;
  const sign = side === "buy" ? 1 : -1;
  const bps = (ref: number, price = executionPrice) => ((sign * (price - ref)) / ref) * 10000;
  const depthPrice = walk(side === "buy" ? asks : bids, quantity);
  const { vwap, twap, mid, arrival, bookTime } = metrics;
  const sameMinute = fills.every(
    (f) => Math.floor(f.timestamp / minute) === Math.floor(Date.parse(bookTime) / minute),
  );
  const result = {
    ...metrics,
    quantity,
    executionPrice,
    fee,
    slippageVwapBps: bps(vwap),
    slippageTwapBps: bps(twap),
    slippageMidBps: sameMinute ? bps(mid) : null,
    snapshotSlippageBps: bps(mid),
    shortfallBps: bps(arrival),
    shortfallQuote: sign * (executionPrice - arrival) * quantity,
    participationPct: (quantity / metrics.volume) * 100,
    depthPrice,
    depthCostBps: depthPrice === null ? null : bps(mid, depthPrice),
    netSlippageBps:
      fee === null ? null : ((sign * (executionPrice - vwap) + fee / quantity) / vwap) * 10000,
  };
  if (Object.values(result).some((x) => typeof x === "number" && !Number.isFinite(x)))
    throw Error("numeric overflow");
  return result;
}

export type Group = ReturnType<typeof measure> &
  Pick<Fill, "exchange" | "symbol" | "side"> & { bucket: string; count: number };
export type FillResult = Omit<Group, "count"> & { timestamp: string; orderId?: string };
export interface Scorecard {
  interval: Interval;
  fills: FillResult[];
  groups: Group[];
}

// Some SDKs reject with a response object. Keep request configuration out of diagnostics.
function sdkMessage(error: unknown): string {
  if (error && typeof error === "object") {
    const data = error as Record<string, unknown>;
    const message = [data.message, data.msg, data.retMsg, data["err-msg"], data.error].find(
      (x) => typeof x === "string",
    );
    if (message) return message;
  }
  return "public SDK request failed";
}

export async function benchmark(input: readonly Fill[], options: Options = {}): Promise<Scorecard> {
  const interval = options.interval ?? "1m";
  if (!Object.hasOwn(intervals, interval)) throw Error("unsupported interval");
  const length = intervals[interval] * minute;
  const windows = new Map<string, { window: Window; rows: { fill: Fill; index: number }[] }>();
  const fills = input
    .map(normalizeFill)
    .filter((f) => !options.exchanges || options.exchanges.includes(f.exchange));
  if (!fills.length) throw Error("no matching fills");
  for (const [index, fill] of fills.entries()) {
    const { exchange, symbol, timestamp } = fill;
    const start = Math.floor(timestamp / length) * length;
    const key = `${exchange} ${symbol} ${start}`;
    const entry = windows.get(key) ?? {
      window: { exchange, symbol, start, end: start + length },
      rows: [],
    };
    entry.rows.push({ fill, index });
    windows.set(key, entry);
  }
  const provider = options.provider ?? (await import("./adapters.js")).liveMarket;
  const card: Scorecard = { interval, fills: [], groups: [] };
  for (const { window, rows } of windows.values()) {
    const { exchange, symbol, start } = window;
    const bucket = new Date(start).toISOString();
    try {
      const refs = prices(await provider(window), window);
      const sides = new Map<Side, Fill[]>();
      for (const { index, fill } of rows) {
        const { side, timestamp, orderId } = fill;
        card.fills[index] = {
          exchange,
          symbol,
          side,
          bucket,
          timestamp: new Date(timestamp).toISOString(),
          orderId,
          ...measure([fill], side, refs),
        };
        const group = sides.get(side) ?? [];
        group.push(fill);
        sides.set(side, group);
      }
      for (const [side, list] of sides) {
        card.groups.push({
          exchange,
          symbol,
          side,
          bucket,
          count: list.length,
          ...measure(list, side, refs),
        });
      }
    } catch (e) {
      const detail = e instanceof Error ? e.message : sdkMessage(e);
      throw Error(`${exchange} ${symbol} ${bucket}: ${detail}`, { cause: e });
    }
  }
  return card;
}

export function compare(card: Scorecard) {
  const sets = new Map<string, Group[]>();
  for (const g of card.groups) {
    const key = `${g.symbol} ${g.side} ${g.bucket}`;
    const list = sets.get(key) ?? [];
    list.push(g);
    sets.set(key, list);
  }
  return [...sets.values()].flatMap((list) =>
    list
      .sort((a, b) => a.slippageVwapBps - b.slippageVwapBps || a.exchange.localeCompare(b.exchange))
      .map((group, i) => ({ ...group, rank: i + 1 })),
  );
}
