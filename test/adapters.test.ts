import assert from "node:assert/strict";
import { after, afterEach, test } from "node:test";
import nock from "nock";
import { liveMarket } from "../src/adapters.js";
import { minute } from "../src/benchmark.js";
import { type Exchange, exchanges } from "../src/fills.js";

nock.disableNetConnect();
afterEach(() => nock.cleanAll());
after(() => nock.enableNetConnect());
const t = 1735689600000;
const sec = t / 1000;
const until = t + minute - 1;
const bar = [t, 100, 110, 90, 105, 4];
const common = { asks: [[106, 2]], bids: [[104, 2]] };
const abbreviated = { a: common.asks, b: common.bids, ts: t };
const named = { open: 100, high: 110, low: 90, close: 105, volume: 4 };
const headers: Partial<Record<Exchange, Record<string, string>>> = {
  gateio: { "x-gate-channel-id": "gateapinode" },
  bybit: { "x-referer": "bybitapinode" },
  bitget: { "x-channel-api-code": "hbnni" },
  coinbase: { "user-agent": "cbnode/1.4.0" },
  kraken: { useragent: "@siebly/kraken-api" },
  htx: { "user-agent": "@siebly/htx-api" },
  kucoin: { locale: "en-US" },
};
function setup(exchange: Exchange, perp: boolean) {
  const quote =
    exchange === "kraken" || exchange === "coinbase"
      ? "USD"
      : exchange === "hyperliquid"
        ? "USDC"
        : "USDT";
  const symbol = `BTC/${quote}${perp ? "-PERP" : ""}`;
  const mock = (host: string) =>
    nock(`https://${host}`, {
      reqheaders: headers[exchange],
      badheaders: [
        "authorization",
        "x-mbx-apikey",
        "kc-api-key",
        "api-key",
        "ok-access-key",
        "x-bapi-api-key",
        "access-key",
        "key",
      ],
    });
  const get = (
    host: string,
    path: string,
    query: Record<string, string | number>,
    data: object,
  ) => {
    mock(host).get(path).query(query).reply(200, data);
  };
  const range = { from: sec, to: sec + 59 };
  const ms = { startTime: t, endTime: until };
  switch (exchange) {
    case "binance": {
      const host = perp ? "fapi.binance.com" : "api.binance.com";
      const prefix = perp ? "/fapi/v1" : "/api/v3";
      get(host, `${prefix}/klines`, { symbol: "BTCUSDT", interval: "1m", ...ms }, [bar]);
      get(
        host,
        `${prefix}/depth`,
        { symbol: "BTCUSDT", limit: 100 },
        perp ? { ...common, E: t } : common,
      );
      break;
    }
    case "bybit": {
      const params = { symbol: "BTCUSDT", category: perp ? "linear" : "spot" };
      get(
        "api.bybit.com",
        "/v5/market/kline",
        { ...params, interval: "1", start: t, end: until },
        { retCode: 0, result: { list: [bar] } },
      );
      get(
        "api.bybit.com",
        "/v5/market/orderbook",
        { ...params, limit: 100 },
        { retCode: 0, result: abbreviated },
      );
      break;
    }
    case "bitget": {
      const params = { symbol: "BTCUSDT", category: perp ? "USDT-FUTURES" : "SPOT" };
      get(
        "api.bitget.com",
        "/api/v3/market/candles",
        { ...params, interval: "1m", ...ms },
        { code: "00000", data: [bar] },
      );
      get(
        "api.bitget.com",
        "/api/v3/market/orderbook",
        { ...params, limit: 100 },
        { code: "00000", data: abbreviated },
      );
      break;
    }
    case "okx": {
      const instId = perp ? "BTC-USDT-SWAP" : "BTC-USDT";
      const host = "www.okx.com";
      get(
        host,
        "/api/v5/market/history-candles",
        { instId, bar: "1m", after: t + minute, limit: 100 },
        { code: "0", msg: "", data: [perp ? [t, 100, 110, 90, 105, 40, 4] : bar] },
      );
      get(
        host,
        "/api/v5/market/books",
        { instId, sz: 100 },
        {
          code: "0",
          msg: "",
          data: [{ ...(perp ? { asks: [[106, 20]], bids: [[104, 20]] } : common), ts: t }],
        },
      );
      if (perp)
        get(
          host,
          "/api/v5/public/instruments",
          { instId, instType: "SWAP" },
          { code: "0", msg: "", data: [{ ctType: "linear", ctValCcy: "BTC", ctVal: "0.1" }] },
        );
      break;
    }
    case "gateio": {
      const host = "api.gateio.ws";
      if (perp) {
        const prefix = "/api/v4/futures/usdt";
        get(host, `${prefix}/candlesticks`, { contract: "BTC_USDT", ...range, interval: "1m" }, [
          { t: sec, o: 100, c: 105, l: 90, h: 110, v: 40 },
        ]);
        get(
          host,
          `${prefix}/order_book`,
          { contract: "BTC_USDT", limit: 100 },
          { current: sec, bids: [{ p: 104, s: 20 }], asks: [{ p: 106, s: 20 }] },
        );
        get(host, `${prefix}/contracts/BTC_USDT`, {}, { quanto_multiplier: "0.1" });
      } else {
        get(
          host,
          "/api/v4/spot/candlesticks",
          { currency_pair: "BTC_USDT", ...range, interval: "1m" },
          [[sec, 400, 105, 110, 90, 100, 4, true]],
        );
        get(
          host,
          "/api/v4/spot/order_book",
          { currency_pair: "BTC_USDT", limit: 100 },
          { ...common, current: t },
        );
      }
      break;
    }
    case "kucoin": {
      const response = (data: object) => ({ code: "200000", data });
      if (perp) {
        const host = "api-futures.kucoin.com";
        get(
          host,
          "/api/v1/kline/query",
          { symbol: "XBTUSDTM", granularity: 1, from: t, to: until },
          response([[t, 100, 110, 90, 105, 40, 420]]),
        );
        get(
          host,
          "/api/v1/level2/depth100",
          { symbol: "XBTUSDTM" },
          response({ bids: [[104, 20]], asks: [[106, 20]], ts: t * 1e6 }),
        );
        get(host, "/api/v1/contracts/XBTUSDTM", {}, response({ multiplier: 0.1 }));
      } else {
        get(
          "api.kucoin.com",
          "/api/v1/market/candles",
          { symbol: "BTC-USDT", type: "1min", startAt: sec, endAt: sec + 59 },
          response([[sec, 100, 105, 110, 90, 4, 420]]),
        );
        get(
          "api.kucoin.com",
          "/api/v1/market/orderbook/level2_100",
          { symbol: "BTC-USDT" },
          response({ ...common, time: t }),
        );
      }
      break;
    }
    case "coinbase": {
      const host = "api.coinbase.com";
      const product_id = perp ? "BTC-PERP-INTX" : "BTC-USD";
      get(
        host,
        `/api/v3/brokerage/market/products/${product_id}/candles`,
        { start: sec, end: sec + 59, granularity: "ONE_MINUTE" },
        { candles: [{ ...named, start: sec }] },
      );
      get(
        host,
        "/api/v3/brokerage/market/product_book",
        { product_id, limit: 100 },
        {
          pricebook: {
            time: new Date(t).toISOString(),
            asks: [{ price: 106, size: 2 }],
            bids: [{ price: 104, size: 2 }],
          },
        },
      );
      break;
    }
    case "hyperliquid": {
      const host = "api.hyperliquid.xyz";
      const coin = perp ? "BTC" : "@1";
      mock(host)
        .post("/info", { type: "allPerpMetas" })
        .reply(200, [{ universe: [{ name: "BTC", szDecimals: 5 }] }]);
      mock(host)
        .post("/info", { type: "spotMeta" })
        .reply(200, {
          tokens: [
            { name: "BTC", index: 1 },
            { name: "USDC", index: 0 },
          ],
          universe: [{ name: "@1", tokens: [1, 0], index: 1 }],
        });
      mock(host).post("/info", { type: "perpDexs" }).reply(200, [null]);
      mock(host)
        .post("/info", { type: "candleSnapshot", req: { coin, interval: "1m", ...ms } })
        .reply(200, [{ t, o: 100, c: 105, h: 110, l: 90, v: 4 }]);
      mock(host)
        .post("/info", { type: "l2Book", coin })
        .reply(200, { time: t, levels: [[{ px: 104, sz: 2 }], [{ px: 106, sz: 2 }]] });
      break;
    }
    case "kraken": {
      if (perp) {
        get("futures.kraken.com", "/api/charts/v1/trade/PF_XBTUSD/1m", range, {
          candles: [{ time: t, ...named }],
        });
        get(
          "futures.kraken.com",
          "/derivatives/api/v3/orderbook",
          { symbol: "PF_XBTUSD" },
          { result: "success", serverTime: new Date(t).toISOString(), orderBook: common },
        );
      } else {
        get(
          "api.kraken.com",
          "/0/public/OHLC",
          { pair: "XBTUSD", interval: 1, since: sec },
          { error: [], result: { last: sec, XXBTZUSD: [[sec, 100, 110, 90, 105, 102, 4, 20]] } },
        );
        get(
          "api.kraken.com",
          "/0/public/Depth",
          { pair: "XBTUSD", count: 100 },
          { error: [], result: { XXBTZUSD: common } },
        );
      }
      break;
    }
    case "htx": {
      const bars = { status: "ok", data: [{ ...named, id: sec, amount: 4, vol: 420 }] };
      if (perp) {
        const host = "api.hbdm.com";
        const contract_code = "BTC-USDT";
        get(
          host,
          "/linear-swap-ex/market/history/kline",
          { contract_code, period: "1min", ...range },
          bars,
        );
        get(
          host,
          "/linear-swap-ex/market/depth",
          { contract_code, type: "step0" },
          { status: "ok", tick: { asks: [[106, 20]], bids: [[104, 20]], ts: t } },
        );
        get(
          host,
          "/linear-swap-api/v1/swap_contract_info",
          { contract_code },
          { status: "ok", data: [{ contract_size: 0.1 }] },
        );
      } else {
        get(
          "api-aws.huobi.pro",
          "/market/history/kline",
          { symbol: "btcusdt", period: "1min", size: 2000 },
          bars,
        );
        get(
          "api-aws.huobi.pro",
          "/market/depth",
          { symbol: "btcusdt", type: "step0" },
          { status: "ok", tick: { ...common, ts: t } },
        );
      }
      break;
    }
  }
  return { exchange, symbol, start: t, end: t + minute };
}

for (const exchange of Object.keys(exchanges) as Exchange[]) {
  for (const perp of [false, true]) {
    test(`${exchange} ${perp ? "perpetual" : "spot"} public SDK requests and native headers`, async () => {
      const before = Date.now();
      const market = await liveMarket(setup(exchange, perp));
      assert.deepEqual(nock.pendingMocks(), []);
      assert.deepEqual(market.candles, [{ time: t, ...named }]);
      if (!perp && (exchange === "binance" || exchange === "kraken"))
        assert.ok(market.book.time >= before && market.book.time <= Date.now());
      else assert.equal(market.book.time, t);
      assert.deepEqual(market.book.asks, common.asks);
      assert.deepEqual(market.book.bids, common.bids);
    });
  }
}
