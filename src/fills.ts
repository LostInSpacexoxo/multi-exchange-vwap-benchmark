import { parse } from "csv-parse/sync";

export const exchanges = {
  gateio: "Gate.io spot and USDT futures candles / order book",
  kucoin: "KuCoin spot and linear futures klines / L2 depth 100",
  coinbase: "Coinbase Advanced public candles / product book (USD spot or INTX perp)",
  hyperliquid: "Hyperliquid spot and USDC perps candle snapshot / L2 book",
  kraken: "Kraken spot OHLC / depth and USD linear trade candles / book",
  htx: "HTX recent spot and USDT swap klines / step0 depth",
  binance: "Binance spot and USD-M klines / depth",
  bybit: "Bybit V5 spot and linear klines / order book",
  okx: "OKX spot and swap history candles / books",
  bitget: "Bitget V3 spot and linear candles / order book",
} as const;
export type Exchange = keyof typeof exchanges;
export type Side = "buy" | "sell";
export interface Fill {
  timestamp: number;
  exchange: Exchange;
  symbol: string;
  side: Side;
  price: number;
  quantity: number;
  fee?: number;
  orderId?: string;
}

function field(value: unknown, name: string): string {
  if (typeof value !== "string" || !value.trim()) throw Error(`expected nonempty ${name}`);
  return value.trim();
}

export function parseExchange(value: unknown): Exchange {
  const id = field(value, "exchange")
    .toLowerCase()
    .replace(/^gate\.io$/, "gateio");
  if (!Object.hasOwn(exchanges, id)) throw Error(`unsupported exchange ${id}`);
  return id as Exchange;
}

export function parseSymbol(value: unknown): string {
  const raw = field(value, "symbol").toUpperCase();
  const [pair, settle, ...extra] = raw.split(":");
  const market = pair?.replace(/[-_/]?(PERP|SWAP)$/, "") ?? "";
  const match =
    /^([A-Z0-9]+)[/_-]([A-Z0-9]+)$/.exec(market) ??
    /^([A-Z0-9]+?)(USDT|USDC|USD|EUR|BTC|ETH)$/.exec(market);
  if (
    !match ||
    match[1] === match[2] ||
    extra.length ||
    (settle !== undefined && settle !== match[2])
  )
    throw Error("invalid symbol, use BASE/QUOTE or BASE/QUOTE-PERP");
  const perp = settle !== undefined || market !== pair;
  if (perp && !["USD", "USDT", "USDC"].includes(String(match[2])))
    throw Error("expected linear perpetual symbol");
  return `${match[1]}/${match[2]}${perp ? "-PERP" : ""}`;
}

function timestamp(value: unknown): number {
  const raw = typeof value === "number" ? String(value) : field(value, "timestamp");
  if (/^\d{10}(\d{3})?$/.test(raw)) return Number(raw) * (raw.length === 10 ? 1000 : 1);
  const ms = Date.parse(raw);
  if (
    !/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(raw) ||
    !Number.isFinite(ms) ||
    new Date(raw.slice(0, 10)).toISOString().slice(0, 10) !== raw.slice(0, 10)
  )
    throw Error("invalid timestamp, use ISO 8601 with timezone or epoch seconds/ms");
  return ms;
}

export function decimal(value: unknown, name: string): number {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  const raw = field(value, name);
  if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) || !Number.isFinite(Number(raw)))
    throw Error(`invalid ${name}`);
  return Number(raw);
}
export function positive(value: unknown, name: string): number {
  const n = decimal(value, name);
  if (n <= 0) throw Error(`${name} must be positive`);
  return n;
}

const required = ["timestamp", "exchange", "symbol", "side", "price", "quantity"];
export function normalizeFill(input: unknown): Fill {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw Error("expected fill object");
  const row = input as Record<string, unknown>;
  const side = field(row.side, "side").toLowerCase();
  if (side !== "buy" && side !== "sell") throw Error("side must be buy or sell");
  const fill: Fill = {
    timestamp: timestamp(row.timestamp),
    exchange: parseExchange(row.exchange),
    symbol: parseSymbol(row.symbol),
    side,
    price: positive(row.price, "price"),
    quantity: positive(row.quantity, "quantity"),
  };
  if (row.fee !== undefined && row.fee !== "") fill.fee = decimal(row.fee, "fee");
  const id = row.orderId ?? row.order_id;
  if (id !== undefined && id !== "")
    fill.orderId = Number.isSafeInteger(id) ? String(id) : field(id, "orderId");
  return fill;
}

export function parseFills(text: string, format: "csv" | "jsonl"): Fill[] {
  const fills: Fill[] = [];
  if (format === "csv") {
    try {
      const rows: { record: unknown; info: { lines: number } }[] = parse(text, {
        bom: true,
        skip_empty_lines: true,
        trim: true,
        info: true,
        columns: (columns: string[]) => {
          const names = columns.map((x) => (x === "order_id" ? "orderId" : x));
          if (new Set(names).size !== names.length) throw Error("duplicate header columns");
          for (const name of required)
            if (!names.includes(name)) throw Error(`missing ${name} column`);
          return names;
        },
      });
      for (const { record, info } of rows) {
        try {
          fills.push(normalizeFill(record));
        } catch (e) {
          throw Error(`line ${info.lines}: ${(e as Error).message}`);
        }
      }
    } catch (e) {
      throw Error(`CSV: ${(e as Error).message}`);
    }
  } else if (format === "jsonl") {
    for (const [index, line] of text
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/)
      .entries()) {
      if (!line.trim()) continue;
      try {
        fills.push(normalizeFill(JSON.parse(line)));
      } catch (e) {
        throw Error(`JSONL line ${index + 1}: ${(e as Error).message}`);
      }
    }
  } else throw Error("expected csv or jsonl");
  if (!fills.length) throw Error("no fills found");
  return fills;
}
