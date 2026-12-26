#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { extname } from "node:path";
import { parseArgs } from "node:util";
import {
  benchmark,
  type Interval,
  intervals,
  type Market,
  type Provider,
  type Scorecard,
} from "./benchmark.js";
import { exchanges, parseExchange, parseFills } from "./fills.js";
import { formatScorecard } from "./report.js";

const usage = `vwap-benchmark 0.1.0 — keyless execution analysis

  vwap-benchmark benchmark --fills <file.csv|file.jsonl> [options]
  vwap-benchmark compare --fills <file> [options]
  vwap-benchmark compare --scorecard <file.json> [--format <format>]
  vwap-benchmark exchanges

  --exchanges <ids>   Comma-separated exchange IDs (repeatable)
  --interval <size>   1m (default), 5m, 15m, 30m or 1h UTC buckets
  --format <format>   table (default), markdown or json
  --offline           Replay the bundled BTC/USDT example market
  --help, -h          Show this help
`;

async function replay(): Promise<Provider> {
  const markets: Record<string, Market> = JSON.parse(
    await readFile(new URL("../examples/market.json", import.meta.url), "utf8"),
  );
  return async ({ exchange, symbol }) => {
    const market = markets[`${exchange} ${symbol}`];
    if (!market) throw Error("no market in offline fixture");
    return market;
  };
}

async function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      offline: { type: "boolean" },
      fills: { type: "string" },
      scorecard: { type: "string" },
      exchanges: { type: "string", multiple: true },
      interval: { type: "string" },
      format: { type: "string" },
    },
  });
  if (values.help || process.argv.length === 2) return console.log(usage);
  const [command] = positionals;
  if (positionals.length !== 1) throw Error("expected one command, see --help");
  if (command === "exchanges") {
    console.log(
      Object.entries(exchanges)
        .map(([id, note]) => `${id.padEnd(13)}${note}`)
        .join("\n"),
    );
    return;
  }
  if (command !== "benchmark" && command !== "compare") throw Error("unknown command, see --help");
  const format = values.format ?? "table";
  if (format !== "table" && format !== "markdown" && format !== "json")
    throw Error("invalid --format");
  let card: Scorecard;
  if (values.scorecard) {
    if (
      command !== "compare" ||
      values.fills ||
      values.interval ||
      values.exchanges ||
      values.offline
    )
      throw Error("use compare --scorecard with only --format");
    card = JSON.parse(await readFile(values.scorecard, "utf8"));
    if (
      !card ||
      !Object.hasOwn(intervals, card.interval) ||
      !Array.isArray(card.groups) ||
      !card.groups.length ||
      card.groups.some((g) => !g || !Number.isFinite(g.slippageVwapBps))
    )
      throw Error("invalid scorecard");
  } else {
    if (!values.fills) throw Error("--fills is required");
    const interval = values.interval ?? "1m";
    if (!Object.hasOwn(intervals, interval)) throw Error("unsupported --interval");
    const ids = values.exchanges?.flatMap((list) => list.split(",").map(parseExchange));
    const ext = extname(values.fills).toLowerCase();
    if (ext !== ".csv" && ext !== ".jsonl") throw Error("expected .csv or .jsonl fills");
    const fills = parseFills(
      await readFile(values.fills, "utf8"),
      ext === ".csv" ? "csv" : "jsonl",
    );
    card = await benchmark(fills, {
      interval: interval as Interval,
      exchanges: ids,
      provider: values.offline ? await replay() : undefined,
    });
  }
  console.log(formatScorecard(card, format, command === "compare"));
}
main().catch((error) => {
  console.error("Error:", error instanceof Error ? error.message : "benchmark failed");
  process.exitCode = 1;
});
