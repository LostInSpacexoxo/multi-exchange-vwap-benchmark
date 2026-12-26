import { SpotClient as HtxSpot, FuturesClient as HtxSwap } from "@siebly/htx-api";
import { RestClient as Hyperliquid } from "@siebly/hyperliquid-api";
import { DerivativesClient, SpotClient as KrakenSpot } from "@siebly/kraken-api";
import { MainClient, USDMClient } from "binance";
import { RestClientV3 } from "bitget-api";
import { RestClientV5 } from "bybit-api";
import { CBAdvancedTradeClient } from "coinbase-api";
import { RestClient as Gate } from "gateio-api";
import { FuturesClient, SpotClient } from "kucoin-api";
import { RestClient as Okx } from "okx-api";
import { type Book, type Candle, type Market, minute, type Window } from "./benchmark.js";
import { decimal, type Exchange, parseSymbol, positive } from "./fills.js";

const network = { timeout: 15000 };
type Request = Window & { base: string; quote: string; perp: boolean; from: number; to: number };
type Adapter = (params: Request) => Promise<Market>;
function candle(
  time: unknown,
  open: unknown,
  high: unknown,
  low: unknown,
  close: unknown,
  volume: unknown,
): Candle {
  return {
    time: positive(time, "candle time"),
    open: positive(open, "open"),
    high: positive(high, "high"),
    low: positive(low, "low"),
    close: positive(close, "close"),
    volume: decimal(volume, "volume"),
  };
}
function standard([t, o, h, l, c, v]: unknown[]) {
  return candle(t, o, h, l, c, v);
}
// Gate futures can use fractional seconds. KuCoin futures uses nanoseconds.
function snapshotTime(value: unknown) {
  const time = positive(value, "book time");
  if (time < 1e11) return Math.round(time * 1000);
  if (time >= 1e17) return Math.floor(time / 1e6);
  return time;
}
function book(
  { bids, asks }: { bids: unknown[][]; asks: unknown[][] },
  time: unknown = Date.now(),
  scale = 1,
): Book {
  const level = ([p, q]: unknown[]): [number, number] => [
    positive(p, "price"),
    positive(q, "size") * scale,
  ];
  return { time: snapshotTime(time), bids: bids.map(level), asks: asks.map(level) };
}
function first<T>(result: T[]): T {
  const item = result[0];
  if (!item) throw Error("empty SDK response");
  return item;
}

const binance: Adapter = async ({ base, quote, perp, start, end }) => {
  const client = perp ? new USDMClient({}, network) : new MainClient({}, network);
  const symbol = base + quote;
  const [bars, depth] = await Promise.all([
    client.getKlines({ symbol, interval: "1m", startTime: start, endTime: end - 1 }),
    client
      .getOrderBook({ symbol, limit: 100 })
      .then((depth) => book(depth, "E" in depth ? depth.E : Date.now())),
  ]);
  return { candles: bars.map(standard), book: depth };
};
const bybit: Adapter = async ({ base, quote, perp, start, end }) => {
  const client = new RestClientV5({}, network);
  const params = { symbol: base + quote, category: perp ? "linear" : "spot" } as const;
  const [bars, depth] = await Promise.all([
    client.getKline({ ...params, interval: "1", start, end: end - 1 }),
    client.getOrderbook({ ...params, limit: 100 }),
  ]);
  if (bars.retCode || depth.retCode) throw Error(bars.retCode ? bars.retMsg : depth.retMsg);
  const { a, b, ts } = depth.result;
  return { candles: bars.result.list.map(standard), book: book({ asks: a, bids: b }, ts) };
};
const bitget: Adapter = async ({ base, quote, perp, start, end }) => {
  const client = new RestClientV3({}, network);
  const params = {
    symbol: base + quote,
    category: !perp ? "SPOT" : quote === "USDT" ? "USDT-FUTURES" : "USDC-FUTURES",
  } as const;
  const [bars, depth] = await Promise.all([
    client.getCandles({
      ...params,
      interval: "1m",
      startTime: String(start),
      endTime: String(end - 1),
    }),
    client.getOrderBook({ ...params, limit: "100" }),
  ]);
  const { a, b, ts } = depth.data;
  return { candles: bars.data.map(standard), book: book({ asks: a, bids: b }, ts) };
};
const okx: Adapter = async ({ base, quote, perp, end }) => {
  const client = new Okx({}, network);
  const instId = `${base}-${quote}${perp ? "-SWAP" : ""}`;
  const [bars, depth, contracts] = await Promise.all([
    client.getHistoricCandles({ instId, bar: "1m", after: String(end), limit: "100" }),
    client.getOrderBook({ instId, sz: "100" }),
    perp ? client.getInstruments({ instType: "SWAP", instId }) : [],
  ]);
  const snapshot = first(depth);
  let scale = 1;
  if (perp) {
    const contract = first(contracts);
    if (contract.ctValCcy !== base || contract.ctType !== "linear")
      throw Error("expected linear contract with base denomination");
    scale = positive(contract.ctVal, "contract value");
  }
  return {
    candles: bars.map(([t, o, h, l, c, v, baseVolume]) =>
      candle(t, o, h, l, c, perp ? baseVolume : v),
    ),
    book: book(snapshot, snapshot.ts, scale),
  };
};
const gateio: Adapter = async ({ base, quote, perp, from, to }) => {
  const client = new Gate({}, network);
  const currency_pair = `${base}_${quote}`;
  if (!perp) {
    const [bars, depth] = await Promise.all([
      client.getSpotCandles({ currency_pair, interval: "1m", from, to }),
      client.getSpotOrderBook({ currency_pair, limit: 100 }),
    ]);
    return {
      candles: bars.map(([t, , c, h, l, o, v]) => candle(Number(t) * 1000, o, h, l, c, v)),
      book: book(depth, depth.current),
    };
  }
  const params = { contract: currency_pair, settle: "usdt" } as const;
  const [bars, depth, info] = await Promise.all([
    client.getFuturesCandles({ ...params, interval: "1m", from, to }),
    client.getFuturesOrderBook({ ...params, limit: 100 }),
    client.getFuturesContract(params),
  ]);
  const scale = positive(info.quanto_multiplier, "contract multiplier");
  const level = ({ p, s }: { p: string; s: number }) => [p, s];
  return {
    candles: bars.map((x) =>
      candle(x.t * 1000, x.o, x.h, x.l, x.c, decimal(x.v, "volume") * scale),
    ),
    book: book({ bids: depth.bids.map(level), asks: depth.asks.map(level) }, depth.current, scale),
  };
};
const kucoin: Adapter = async ({ base, quote, perp, start, end, from, to }) => {
  if (!perp) {
    const client = new SpotClient({}, network);
    const symbol = `${base}-${quote}`;
    const [bars, depth] = await Promise.all([
      client.getKlines({ symbol, type: "1min", startAt: from, endAt: to }),
      client.getOrderBookLevel100({ symbol }),
    ]);
    return {
      candles: bars.data.map(([t, o, c, h, l, v]) => candle(Number(t) * 1000, o, h, l, c, v)),
      book: book(depth.data, depth.data.time),
    };
  }
  const client = new FuturesClient({}, network);
  const symbol = `${base === "BTC" ? "XBT" : base}${quote}M`;
  const [bars, depth, info] = await Promise.all([
    client.getKlines({ symbol, granularity: 1, from: start, to: end - 1 }),
    client.getPartOrderBookLevel2Depth100({ symbol }),
    client.getSymbol({ symbol }),
  ]);
  const scale = positive(info.data.multiplier, "contract multiplier");
  return {
    candles: bars.data.map(([t, o, h, l, c, v]) => candle(t, o, h, l, c, v * scale)),
    book: book(depth.data, depth.data.ts, scale),
  };
};
const coinbase: Adapter = async ({ base, quote, perp, from, to }) => {
  const client = new CBAdvancedTradeClient({}, network);
  const product_id = perp ? `${base}-PERP-INTX` : `${base}-${quote}`;
  const [bars, { pricebook }] = await Promise.all([
    client.getPublicProductCandles({
      product_id,
      start: String(from),
      end: String(to),
      granularity: "ONE_MINUTE",
    }),
    client.getPublicProductBook({ product_id, limit: 100 }),
  ]);
  const level = ({ price, size }: { price: string; size: string }) => [price, size];
  return {
    candles: bars.candles.map((x) =>
      candle(Number(x.start) * 1000, x.open, x.high, x.low, x.close, x.volume),
    ),
    book: book(
      { asks: pricebook.asks.map(level), bids: pricebook.bids.map(level) },
      Date.parse(pricebook.time),
    ),
  };
};
const hyperliquid: Adapter = async ({ base, perp, symbol, start, end }) => {
  const client = new Hyperliquid({}, network);
  const coin = perp ? base : symbol;
  const [bars, depth] = await Promise.all([
    client.getCandles({ coin, interval: "1m", startTime: start, endTime: end - 1 }),
    client.getOrderBook({ coin }),
  ]);
  const level = ({ px, sz }: { px: string; sz: string }) => [px, sz];
  return {
    candles: bars.map((x) => candle(x.t, x.o, x.h, x.l, x.c, x.v)),
    book: book({ bids: depth.levels[0].map(level), asks: depth.levels[1].map(level) }, depth.time),
  };
};
const kraken: Adapter = async ({ base, quote, perp, from, to }) => {
  const pair = (base === "BTC" ? "XBT" : base) + quote;
  if (!perp) {
    const client = new KrakenSpot({}, network);
    const [bars, depth] = await Promise.all([
      client.getCandles({ pair, interval: 1, since: from }),
      client
        .getOrderBook({ pair, count: 100 })
        .then((depth) => book(first(Object.values(depth.result)))),
    ]);
    const data = Object.values(bars.result).find((x) => Array.isArray(x));
    if (!data) throw Error("no OHLC candles");
    return {
      candles: data.map(([t, o, h, l, c, , v]) => candle(t * 1000, o, h, l, c, v)),
      book: depth,
    };
  }
  const client = new DerivativesClient({}, network);
  const symbol = `PF_${pair}`;
  const [bars, depth] = await Promise.all([
    client.getCandles({ symbol, tickType: "trade", resolution: "1m", from, to }),
    client.getOrderbook({ symbol }),
  ]);
  return {
    candles: bars.candles.map((x) => candle(x.time, x.open, x.high, x.low, x.close, x.volume)),
    book: book(depth.orderBook, Date.parse(depth.serverTime)),
  };
};
const htx: Adapter = async ({ base, quote, perp, from, to, start }) => {
  const bar = (x: {
    id: number;
    open: number;
    high: number;
    low: number;
    close: number;
    amount: number;
  }) => candle(x.id * 1000, x.open, x.high, x.low, x.close, x.amount);
  if (!perp) {
    const client = new HtxSpot({}, network);
    const symbol = (base + quote).toLowerCase();
    const size = Math.max(2, Math.min(2000, Math.ceil((Date.now() - start) / minute) + 1));
    const [bars, depth] = await Promise.all([
      client.getKlines({ symbol, period: "1min", size }),
      client.getMarketDepth({ symbol, type: "step0" }),
    ]);
    return { candles: bars.data.map(bar), book: book(depth.tick, depth.tick.ts) };
  }
  const client = new HtxSwap({}, network);
  const contract_code = `${base}-${quote}`;
  const [bars, depth, info] = await Promise.all([
    client.getLinearSwapKlines({ contract_code, period: "1min", from, to }),
    client.getLinearSwapMarketDepth({ contract_code, type: "step0" }),
    client.getLinearSwapContractInfo({ contract_code }),
  ]);
  return {
    candles: bars.data.map(bar),
    book: book(
      depth.tick,
      depth.tick.ts,
      positive(first(info.data).contract_size, "contract size"),
    ),
  };
};

const adapters: Record<Exchange, Adapter> = {
  gateio,
  kucoin,
  coinbase,
  hyperliquid,
  kraken,
  htx,
  binance,
  bybit,
  okx,
  bitget,
};
const quotes: Record<Exchange, string[]> = {
  gateio: ["USDT"],
  htx: ["USDT"],
  coinbase: ["USD"],
  kraken: ["USD"],
  hyperliquid: ["USDC"],
  binance: ["USDT", "USDC"],
  kucoin: ["USDT", "USDC"],
  bybit: ["USDT", "USDC"],
  okx: ["USDT", "USDC"],
  bitget: ["USDT", "USDC"],
};

export async function liveMarket(window: Window): Promise<Market> {
  const { exchange, start, end } = window;
  const symbol = parseSymbol(window.symbol);
  const perp = symbol.endsWith("-PERP");
  const [base, quote] = symbol.replace(/-PERP$/, "").split("/");
  if (!base || !quote || (perp && !quotes[exchange].includes(quote)))
    throw Error("unsupported linear perpetual quote");
  const result = await adapters[exchange]({
    ...window,
    symbol,
    base,
    quote,
    perp,
    from: start / 1000,
    to: end / 1000 - 1,
  });
  return { ...result, candles: result.candles.filter((x) => x.time >= start && x.time < end) };
}
