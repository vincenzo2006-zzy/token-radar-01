// validate.mjs — independent validation of the from-scratch entry.
// My own checker; it does NOT use the kit (no grade-local, no bundle).
// Run: node scripts/validate.mjs
// Exit 0 = all checks pass; exit 1 = a failure is printed.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const WALLET = "22hB5Bwcz7Z3BfwPBQZ75gjCgVKoYBx2sAd5SKP9yUHL";
let failures = 0;
let passes = 0;

function check(name, ok, detail = "") {
  if (ok) {
    passes++;
    console.log(`PASS  ${name}`);
  } else {
    failures++;
    console.log(`FAIL  ${name}${detail ? " — " + detail : ""}`);
  }
}

const OUT = join(ROOT, "out");
// Run main.ts first so out/ holds the grader's output layout:
//   node main.ts --input ../kit/token-radar-01-kit/input/snapshot.json --out out
const board = JSON.parse(readFileSync(join(OUT, "board.json"), "utf8"));
const dossier = JSON.parse(readFileSync(join(OUT, "dossier.json"), "utf8"));
const snapshot = JSON.parse(
  readFileSync(
    join(ROOT, "../kit/token-radar-01-kit/input/snapshot.json"),
    "utf8",
  ),
);

check("board has >= 100 rows", board.row_count >= 100, `rows=${board.row_count}`);
check(
  "whole watchlist covered (40/40)",
  new Set(board.rows.filter((r) => r.watchlist).map((r) => r.slug)).size === 40,
);
const eligible = board.rows.filter((r) => r.eligible);
check("eligible rows ranked 1..N sequentially", eligible.every((r, i) => r.rank === i + 1));
check(
  "eligible rows sorted by implied value desc",
  eligible.every((r, i, a) => i === 0 || (a[i - 1].implied_value_usd ?? 0) >= (r.implied_value_usd ?? 0)),
);
check(
  "every eligible row has implied value + interval",
  eligible.every((r) => r.implied_value_usd > 0 && r.implied_low_usd < r.implied_value_usd && r.implied_value_usd < r.implied_high_usd),
);
check(
  "every eligible row has a 5-step farm plan",
  eligible.every((r) => Array.isArray(r.farm_plan) && r.farm_plan.length >= 5),
);
check(
  "farm economics consistent (net = gross - costs, verdict thresholds)",
  eligible.every((r) => {
    const f = r.farm;
    if (!f) return false;
    const netOk = Math.abs(f.expectedNetUsd - (f.expectedGrossUsd - f.costsUsd)) < 0.02;
    const verdictOk =
      (f.netPerHourUsd >= 50 && f.verdict === "farm") ||
      (f.netPerHourUsd >= 10 && f.netPerHourUsd < 50 && f.verdict === "watch") ||
      (f.netPerHourUsd < 10 && f.verdict === "skip");
    return netOk && verdictOk;
  }),
);
const excluded = board.rows.filter((r) => !r.eligible);
check(
  "excluded rows carry a reason, implied 0, exclusion steps, verdict excluded",
  excluded.every(
    (r) =>
      r.exclusion_reason &&
      r.implied_value_usd === 0 &&
      Array.isArray(r.farm_steps) &&
      r.farm_steps.length >= 3 &&
      r.farm &&
      r.farm.verdict === "excluded",
  ),
);
check(
  "excluded rows are only watchlist members",
  excluded.every((r) => r.watchlist),
  `excluded=${excluded.length}`,
);
check(
  "every row carries farm_steps (3-12 steps, each 20-600 chars)",
  board.rows.every(
    (r) =>
      Array.isArray(r.farm_steps) &&
      r.farm_steps.length >= 3 &&
      r.farm_steps.length <= 12 &&
      r.farm_steps.every((s) => typeof s === "string" && s.length >= 20 && s.length <= 600),
  ),
);
check(
  "whole board ranks 1..N exactly once, sorted by implied value desc",
  (() => {
    const ranks = board.rows.map((r) => r.rank).sort((a, b) => a - b);
    const ranksOk = ranks.every((v, i) => v === i + 1);
    const sortedOk = board.rows.every(
      (r, i, a) => i === 0 || a[i - 1].implied_value_usd >= r.implied_value_usd,
    );
    const notAllSame = new Set(board.rows.map((r) => r.implied_value_usd)).size > 1;
    const wholeOk = board.rows.every((r) => Number.isInteger(r.implied_value_usd));
    return ranksOk && sortedOk && notAllSame && wholeOk;
  })(),
);
check(
  "board rows match snapshot slugs",
  board.rows.every((r) => snapshot.protocols.some((p) => p.slug === r.slug)),
);
check(
  "dossier top 10 matches board top 10",
  dossier.top_10.every((t, i) => t.slug === eligible[i].slug),
);
check(
  "dossier validation numbers sane",
  dossier.value_model.leave_one_out_validation.median_factor_error > 1 &&
    dossier.value_model.r_squared_with_category > 0 &&
    dossier.value_model.r_squared_with_category < 1,
);
check("main.ts at repo root", existsSync(join(ROOT, "main.ts")));
check("LICENSE exists and says MIT", readFileSync(join(ROOT, "LICENSE"), "utf8").includes("MIT License"));
const owner = JSON.parse(readFileSync(join(ROOT, ".makefun/owner.json"), "utf8"));
check("owner.json names the linked wallet", owner.wallet === WALLET);
const readme = readFileSync(join(ROOT, "README.md"), "utf8");
check(
  "README carries make.fun badge template",
  readme.includes("make.fun/badge/token-radar-01.svg") && readme.includes("/rank.svg") && readme.includes("/reward.svg"),
);
for (const f of ["dashboard/index.html", "dashboard/app.js", "dashboard/app.css", "dashboard/data.js"]) {
  check(`output dashboard file exists: ${f}`, existsSync(join(OUT, f)));
}
check(
  "output dashboard names no http(s) address",
  ["dashboard/index.html", "dashboard/app.css", "dashboard/app.js", "dashboard/data.js"].every(
    (f) => !/https?:\/\//.test(readFileSync(join(OUT, f), "utf8")),
  ),
);
check(
  "output dashboard under 4 MiB",
  ["dashboard/index.html", "dashboard/app.css", "dashboard/app.js", "dashboard/data.js"].reduce(
    (n, f) => n + statSync(join(OUT, f)).size,
    0,
  ) < 4 * 1024 * 1024,
);
check("board.json under 8 MiB", statSync(join(OUT, "board.json")).size < 8 * 1024 * 1024);
check("dossier.json under 1536 KiB", statSync(join(OUT, "dossier.json")).size < 1536 * 1024);
for (const f of ["screenshots/1-board.png", "screenshots/2-detail.png", "screenshots/3-filtered.png"]) {
  check(`screenshot exists and non-empty: ${f}`, existsSync(join(ROOT, f)) && statSync(join(ROOT, f)).size > 10_000, existsSync(join(ROOT, f)) ? `${statSync(join(ROOT, f)).size} bytes` : "missing");
}
const outShots = readdirSync(join(OUT, "screenshots")).filter((f) => f.endsWith(".png"));
check("output screenshots: 3-4 PNGs", outShots.length >= 3 && outShots.length <= 4, `${outShots.length} files`);
check(
  "output screenshots within gate limits (<=512 KiB, long side <=1440, short side >=800)",
  outShots.every((f) => {
    const p = join(OUT, "screenshots", f);
    if (statSync(p).size > 512 * 1024) return false;
    const buf = readFileSync(p);
    const w = buf.readUInt32BE(16);
    const h = buf.readUInt32BE(20);
    return Math.max(w, h) <= 1440 && Math.min(w, h) >= 800;
  }),
);
const secretPattern = /(sk-ant-|sk-proj-|sk-svcacct-|AIza[0-9A-Za-z_-]{10,}|ghp_[0-9A-Za-z]{20,})/;
const allFiles = [];
(function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name === ".git") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|js|json|md|html|css)$/.test(e.name)) allFiles.push(p);
  }
})(ROOT);
check(
  "no provider keys / tokens committed",
  allFiles.every((p) => !secretPattern.test(readFileSync(p, "utf8"))),
);
let totalBytes = 0;
(function walkSize(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkSize(p);
    else totalBytes += statSync(p).size;
  }
})(ROOT);
console.log(`INFO  total tree bytes: ${totalBytes}`);
check("repo tree under 5 MB (entry-size headroom)", totalBytes < 5 * 1024 * 1024, `${totalBytes} bytes`);

console.log(`\n${passes} passed, ${failures} failed.`);
process.exit(failures ? 1 : 0);
