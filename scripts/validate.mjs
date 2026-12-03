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

const board = JSON.parse(readFileSync(join(ROOT, "board.json"), "utf8"));
const dossier = JSON.parse(readFileSync(join(ROOT, "dossier.json"), "utf8"));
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
  "excluded rows carry a reason and no implied value",
  excluded.every((r) => r.exclusion_reason && r.implied_value_usd === null && r.farm_plan === null),
);
check(
  "excluded rows are only watchlist members",
  excluded.every((r) => r.watchlist),
  `excluded=${excluded.length}`,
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
  check(`dashboard file exists: ${f}`, existsSync(join(ROOT, f)));
}
for (const f of ["screenshots/1-board.png", "screenshots/2-detail.png", "screenshots/3-filtered.png"]) {
  check(`screenshot exists and non-empty: ${f}`, existsSync(join(ROOT, f)) && statSync(join(ROOT, f)).size > 10_000, existsSync(join(ROOT, f)) ? `${statSync(join(ROOT, f)).size} bytes` : "missing");
}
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
