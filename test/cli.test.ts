import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Scorecard } from "../src/benchmark.js";
import { formatScorecard } from "../src/report.js";

const args = ["--fills", "examples/fills.csv", "--offline", "--interval", "5m"];
function cli(...args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], {
    encoding: "utf8",
    timeout: 10000,
  });
}
function run(...args: string[]) {
  const result = cli(...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trimEnd();
}
test("offline help, exchanges and table", () => {
  assert.match(run("--help"), /benchmark --fills/);
  assert.equal(run("exchanges").split("\n").length, 10);
  const table = run("benchmark", ...args, "--exchanges", "bybit");
  assert.match(table, /bybit/);
  assert.doesNotMatch(table, /binance/);
  assert.match(table, /VWAP/);
});
test("JSON and Markdown expose group and per-fill metrics; compare ranks a saved card", (t) => {
  const json = run("benchmark", ...args, "--format", "json");
  const card: Scorecard = JSON.parse(json);
  assert.equal(card.fills.length, 4);
  assert.equal(card.groups.length, 3);
  assert.equal(card.groups[0]?.vwap, 95012);
  assert.equal(card.groups[0]?.twap, 95000);
  assert.equal(card.fills[0]?.orderId, "A");
  assert.equal(card.groups[2]?.netSlippageBps, null);
  assert.equal(formatScorecard(card, "json"), json);
  const md = run("benchmark", ...args, "--format", "markdown");
  assert.equal(formatScorecard(card, "markdown"), md);
  assert.match(md, /^# Execution/);
  assert.match(md, /## Fills/);
  assert.match(md, /\| binance \| BTC\/USDT \| buy \|/);
  const dir = mkdtempSync(join(tmpdir(), "vwap-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "card.json");
  writeFileSync(file, json);
  const ranks = JSON.parse(run("compare", "--scorecard", file, "--format", "json"));
  assert.equal(ranks[0].exchange, "bybit");
  assert.equal(ranks[1].rank, 2);
  assert.equal(ranks[2].rank, 1);
  assert.match(run("compare", ...args), /Rank/);
});
test("invalid inputs exit nonzero without emitting a partial scorecard", () => {
  for (const bad of [
    ["invalid"],
    ["benchmark"],
    ["benchmark", ...args, "--format", "html"],
    ["benchmark", ...args, "--exchanges", "unknown"],
    ["benchmark", ...args, "--exchanges", "kraken"],
    ["benchmark", "--fills", "README.md"],
  ]) {
    const result = cli(...bad);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.match(result.stderr, /error/i);
  }
});
test("JSONL replay reports fill timestamps and IDs, malformed saved groups fail", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "vwap-jsonl-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const file = join(dir, "input.jsonl");
  const input = {
    exchange: "binance",
    symbol: "BTCUSDT",
    timestamp: 1735689670,
    side: "buy",
    price: 95010,
    quantity: 0.2,
    order_id: "abc",
  };
  writeFileSync(file, JSON.stringify(input));
  const data = JSON.parse(run("benchmark", "--offline", "--fills", file, "--format", "json"));
  assert.equal(data.fills[0].timestamp, "2025-01-01T00:01:10.000Z");
  assert.equal(data.fills[0].orderId, "abc");
  assert.equal(data.groups[0].vwap, 95000);
  for (const group of [
    { slippageVwapBps: 0 },
    { ...data.groups[0], symbol: "invalid|symbol" },
    { ...data.groups[0], bookTime: "invalid" },
  ]) {
    writeFileSync(file, JSON.stringify({ ...data, groups: [group] }));
    const result = cli("compare", "--scorecard", file, "--format", "json");
    assert.equal(result.status, 1);
    assert.match(result.stderr, /invalid scorecard/);
  }
});
