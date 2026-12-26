import assert from "node:assert/strict";
import test from "node:test";
import { parseFills } from "../src/fills.js";

const header = "timestamp,exchange,symbol,side,price,quantity,fee,order_id";
const row = '2025-01-01T01:00:00+01:00,Gate.io,btc-usdt,Buy,100,2,-0.5,"id, ""a"""';
const fill = {
  timestamp: 1735689600000,
  exchange: "gateio",
  symbol: "BTC/USDT",
  side: "buy",
  price: 100,
  quantity: 2,
  fee: -0.5,
  orderId: 'id, "a"',
};
test("CSV BOM, CRLF, escaped quotes, UTC and rebates", () => {
  assert.deepEqual(parseFills("\ufeff" + header + "\r\n" + row + "\r\n", "csv"), [fill]);
});
test("JSONL accepts seconds, milliseconds, compact and linear symbols", () => {
  const lines = [
    { ...fill, timestamp: 1735689600, symbol: "BTCUSDT" },
    { ...fill, symbol: "BTC/USDT:USDT" },
    { ...fill, symbol: "BTC-USDT-SWAP" },
  ];
  assert.deepEqual(parseFills(lines.map((x) => JSON.stringify(x)).join("\n\n"), "jsonl"), [
    fill,
    ...Array(2).fill({ ...fill, symbol: "BTC/USDT-PERP" }),
  ]);
});
test("required columns and bad CSV records have context", () => {
  for (const data of [
    "",
    header,
    header.replace("price", "price2"),
    header.replace("price", "fee"),
    header + "\n1,2",
    header + '\n"oops',
  ]) {
    assert.throws(() => parseFills(data, "csv"), /CSV|fills|column|header/i);
  }
  assert.throws(() => parseFills(header + "\n" + row.replace("Buy", "hold"), "csv"), /2.*side/);
});
test("reject malformed fields with line and field", () => {
  for (const [key, value] of Object.entries({
    timestamp: "2025-02-30T00:00:00Z",
    price: 0,
    quantity: "-1",
    fee: "0x2",
    orderId: {},
    exchange: "invalid",
    side: "short",
    symbol: "BTC/USDT:BTC",
  })) {
    assert.throws(
      () => parseFills("\n" + JSON.stringify({ ...fill, [key]: value }), "jsonl"),
      new RegExp("2.*" + key),
    );
  }
  for (const data of [
    "null",
    "[]",
    "{",
    "{}",
    ...["2025-01-01T00:00:00", false, "123"].map((timestamp) =>
      JSON.stringify({ ...fill, timestamp }),
    ),
  ]) {
    assert.throws(() => parseFills(data, "jsonl"), /1/);
  }
});
