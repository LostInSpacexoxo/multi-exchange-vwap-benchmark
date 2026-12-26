import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const temp = mkdtempSync(join(tmpdir(), "vwap-pack-"));
const run = (file, args, cwd = temp) => execFileSync(file, args, { cwd, encoding: "utf8" });
try {
  const [pack] = JSON.parse(
    run("npm", ["pack", "--json", "--pack-destination", temp], process.cwd()),
  );
  const archive = join(temp, pack.filename);
  const files = run("tar", ["-tzf", archive]).trim().split("\n");
  const expected = [
    "package.json",
    "README.md",
    "LICENSE",
    "examples/market.json",
    "examples/fills.csv",
    ...["adapters", "benchmark", "cli", "fills", "report", "index"].flatMap((name) => [
      `dist/${name}.js`,
      `dist/${name}.d.ts`,
    ]),
  ];
  assert.deepEqual(files.sort(), expected.map((path) => `package/${path}`).sort());
  const forbidden = [
    /\/(?:workspace|Users|home|tmp|private\/var)\//i,
    /[a-z]:\\(?:Users|Documents)\\/i,
    /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
    /(?:gh[pousr]_|github_pat_|npm_)[\w-]{25,}/,
    /(?:api[_-]?key|secret|password|token)\s*["']?\s*[:=]\s*["'][^"']+["']/i,
  ];
  for (const file of files) {
    const contents = run("tar", ["-xOzf", archive, file]);
    assert.ok(
      !forbidden.some((test) => test.test(contents)) && !contents.includes(process.cwd()),
      `check sensitive content or local paths in ${file}`,
    );
  }
  writeFileSync(join(temp, "package.json"), JSON.stringify({ private: true, type: "module" }));
  run("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts", archive]);
  const cli = join(temp, "node_modules", ".bin", "vwap-benchmark");
  assert.match(run(cli, ["--help"]), /benchmark --fills/);
  const sample = "node_modules/multi-exchange-vwap-benchmark/examples/fills.csv";
  const output = run(cli, ["benchmark", "--offline", "--fills", sample, "--format", "json"]);
  assert.equal(JSON.parse(output).fills.length, 4);
  run(process.execPath, [
    "--input-type=module",
    "-e",
    `
 import {benchmark,parseFills,formatScorecard,exchanges,compare,liveMarket} from "multi-exchange-vwap-benchmark";
 if([benchmark,parseFills,formatScorecard,compare,liveMarket].some(fn=>typeof fn!=="function") || Object.keys(exchanges).length!==10) throw Error("missing exports");
 `,
  ]);
  console.log(
    `Verified ${pack.filename} (${files.length} files), installed CLI, offline example and ESM import.`,
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
