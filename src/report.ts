import { compare, type FillResult, type Group, intervals, type Scorecard } from "./benchmark.js";
import { exchanges } from "./fills.js";

export type Format = "table" | "markdown" | "json";

function number(n: number | null) {
  return n === null ? "—" : n.toFixed(2);
}
function grid(rows: string[][], markdown: boolean) {
  const header = rows[0];
  if (!header) return "";
  if (markdown) {
    const lines = [header, header.map(() => "---"), ...rows.slice(1)];
    return lines.map((row) => `| ${row.join(" | ")} |`).join("\n");
  }
  const widths = header.map((label, i) =>
    rows.reduce((width, row) => Math.max(width, row[i]?.length ?? 0), label.length),
  );
  return rows
    .map((row) =>
      row
        .map((cell, i) => cell.padEnd(widths[i] ?? 0))
        .join("  ")
        .trimEnd(),
    )
    .join("\n");
}
function costs(row: Group | FillResult) {
  return [
    row.slippageVwapBps,
    row.slippageTwapBps,
    row.slippageMidBps,
    row.shortfallBps,
    row.netSlippageBps,
    row.depthCostBps,
    row.participationPct,
  ].map(number);
}
export function formatScorecard(card: Scorecard, format: Format = "table", ranked = false): string {
  const groups = ranked ? compare(card) : card.groups;
  if (format === "json") return JSON.stringify(ranked ? groups : card, null, 2);
  const labels = ["VWAP", "TWAP", "Mid", "IS", "Net", "Depth", "Part %"];
  const table = grid(
    [
      [...(ranked ? ["Rank"] : []), "Bucket UTC", "Venue", "Symbol", "Side", "N", ...labels],
      ...groups.map((g) => [
        ...("rank" in g ? [String(g.rank)] : []),
        g.bucket.slice(0, 16),
        g.exchange,
        g.symbol,
        g.side,
        String(g.count),
        ...costs(g),
      ]),
    ],
    format === "markdown",
  );
  const note =
    "Costs in bps (+ adverse). IS = shortfall. Depth uses snapshot mid. Part % = participation.";
  if (format === "table") return [table, note].join("\n");
  const sections = [
    `# ${ranked ? "Venue ranking" : "Execution scorecard"} (${card.interval})`,
    note,
    "## Groups",
    table,
    "## Reference prices and depth",
    grid(
      [
        [
          "Bucket UTC",
          "Venue",
          "Symbol",
          "Side",
          "Qty",
          "Execution",
          "Bars",
          "Arrival",
          "VWAP",
          "TWAP",
          "Book UTC",
          "Mid",
          "Walk",
        ],
        ...groups.map((g) => [
          g.bucket,
          g.exchange,
          g.symbol,
          g.side,
          ...[g.quantity, g.executionPrice, g.candleCount, g.arrival, g.vwap, g.twap].map((n) =>
            String(Number(n.toPrecision(10))),
          ),
          g.bookTime,
          String(g.mid),
          g.depthPrice === null ? "—" : String(Number(g.depthPrice.toPrecision(10))),
        ]),
      ],
      true,
    ),
  ];
  if (!ranked)
    sections.push(
      "## Fills",
      grid(
        [
          ["Time UTC", "Venue", "Symbol", "Side", "Price", "Qty", ...labels],
          ...card.fills.map((f) => [
            f.timestamp,
            f.exchange,
            f.symbol,
            f.side,
            String(f.executionPrice),
            String(f.quantity),
            ...costs(f),
          ]),
        ],
        true,
      ),
    );
  return sections.join("\n\n");
}

// Validate persisted data before sorting or copying any fields into the report.
export function readScorecard(json: string): Scorecard {
  const card: Scorecard = JSON.parse(json);
  const timestamp = (value: string) =>
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value;
  function valid(g: Group) {
    return (
      g &&
      typeof g.exchange === "string" &&
      Object.hasOwn(exchanges, g.exchange) &&
      typeof g.symbol === "string" &&
      /^[A-Z0-9]+\/[A-Z0-9]+(?:-PERP)?$/.test(g.symbol) &&
      (g.side === "buy" || g.side === "sell") &&
      timestamp(g.bucket) &&
      timestamp(g.bookTime) &&
      Number.isSafeInteger(g.count) &&
      g.count > 0 &&
      Number.isSafeInteger(g.candleCount) &&
      g.candleCount > 0 &&
      [g.quantity, g.executionPrice, g.arrival, g.vwap, g.twap, g.mid, g.volume].every(
        (n) => Number.isFinite(n) && n > 0,
      ) &&
      [
        g.slippageVwapBps,
        g.slippageTwapBps,
        g.shortfallBps,
        g.shortfallQuote,
        g.snapshotSlippageBps,
        g.participationPct,
      ].every(Number.isFinite) &&
      [g.fee, g.netSlippageBps, g.depthPrice, g.depthCostBps, g.slippageMidBps].every(
        (n) => n === null || Number.isFinite(n),
      )
    );
  }
  if (
    !card ||
    typeof card.interval !== "string" ||
    !Object.hasOwn(intervals, card.interval) ||
    !Array.isArray(card.groups) ||
    !card.groups.length ||
    !card.groups.every(valid)
  )
    throw Error("invalid scorecard");
  return card;
}
