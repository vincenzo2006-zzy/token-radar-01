// main.ts — token launch radar entrypoint (make.fun token-radar-01).
//
// Run:  node main.ts --input <snapshot.json> --out out
//        MAKEFUN_INPUT_DIR=/input MAKEFUN_OUTPUT_DIR=/output node main.ts
//
// What it does, in order:
//   1. Reads the sealed DefiLlama snapshot (758 protocols, 40 watchlist).
//   2. Fits the value model (lib/model.ts) on the protocols that have a
//      market cap: log(mcap) ~ log(tvl) + shrunk category adjustment.
//   3. Applies the eligibility rules (lib/farm.ts): no token signal, not
//      a wrapped/staked product, not a CEX/bridge, not a stablecoin.
//   4. Ranks the eligible protocols by implied launch value, attaches a
//      farm plan + farm economics to every row, and appends the watchlist
//      members that were excluded as flagged rows (so all 40 watchlist
//      protocols appear on the board). Excluded rows rank after every
//      eligible row with implied_value_usd 0 — the model does not apply
//      to them — and carry farm_steps that say why there is nothing to
//      farm, so every row has a rank, a whole implied value and steps.
//   5. Writes board.json + dossier.json to the output directory, plus
//      dashboard/ (index.html, app.css, app.js, generated data.js) and
//      screenshots/ (the dashboard PNGs) — the grader's gate reads them
//      from /output.
//
// Grader contract (from requirements.json): run as `node /bot/main.ts`
// with no network, /bot read-only, input read-only at /input, output
// writable at /output, 120 s, 1 CPU, 1024 MB. This file honours it:
// it reads only from the input directory, writes only to the output
// directory (unless --emit-dashboard-data is passed for a local run),
// uses no network, no wall-clock time (dates come from the snapshot),
// no randomness, and no dependencies. Two runs on the same input are
// byte-identical.
//
// It makes NO model calls: the grader runs with no network, and the
// model_call floor in requirements.json scopes itself to agent/v1
// competitions, while this one is harness program/v1, judged by an AI
// judge comparing dashboards. That scope judgement is flagged as an open
// question in README.md.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fitModel, predictLogMcap } from "./lib/model.ts";
import {
  excludedFarmSteps,
  exclusionExplanation,
  exclusionReason,
  farmEconomics,
  farmPlan,
  FARM_ASSUMPTIONS,
  type Protocol,
} from "./lib/farm.ts";

interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: Protocol[];
  watchlist: string[];
}

interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  watchlist: boolean;
  eligible: boolean;
  exclusion_reason: string | null;
  exclusion_explanation: string | null;
  token_status: string;
  implied_value_usd: number;
  implied_low_usd: number;
  implied_high_usd: number;
  farm_plan: string[];
  // The gate's board_file row requires every row to carry farm_steps, an
  // array of strings; for eligible rows it is the farm plan, for excluded
  // rows it is the exclusion steps (why there is nothing to farm).
  farm_steps: string[];
  farm: ReturnType<typeof farmEconomics>;
}

function roundUsd(v: number): number {
  return Math.round(v);
}

function parseArgs(argv: string[]): {
  input: string | null;
  out: string | null;
  emitDashboardData: boolean;
} {
  let input: string | null = null;
  let out: string | null = null;
  let emitDashboardData = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--input" && i + 1 < argv.length) input = argv[++i];
    else if (argv[i] === "--out" && i + 1 < argv.length) out = argv[++i];
    else if (argv[i] === "--emit-dashboard-data") emitDashboardData = true;
  }
  return { input, out, emitDashboardData };
}

function findSnapshot(explicit: string | null): Snapshot {
  const candidates: string[] = [];
  if (explicit) candidates.push(explicit);
  const inputDir = process.env.MAKEFUN_INPUT_DIR;
  if (inputDir && existsSync(inputDir)) {
    // The grader's /input holds the competition input. Pick the .json
    // file that carries the protocols + watchlist keys (sorted, so the
    // choice is deterministic if several files are present).
    const files = readdirSync(inputDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
    for (const f of files) candidates.push(join(inputDir, f));
  }
  candidates.push(join(process.cwd(), "input", "snapshot.json"));
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<Snapshot>;
      if (Array.isArray(parsed.protocols) && Array.isArray(parsed.watchlist)) {
        return parsed as Snapshot;
      }
    } catch {
      // Not the snapshot — keep looking.
    }
  }
  throw new Error(
    "Snapshot not found: pass --input <snapshot.json> or set MAKEFUN_INPUT_DIR to a directory holding it.",
  );
}

function daysBetween(fromIso: string, toIso: string): number {
  const ms = Date.parse(toIso) - Date.parse(fromIso);
  return Math.round(ms / 86_400_000);
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  const snapshot = findSnapshot(args.input);
  const outDir =
    args.out ?? process.env.MAKEFUN_OUTPUT_DIR ?? join(process.cwd(), "out");

  const fit = fitModel(
    snapshot.protocols.map((p) => ({
      tvlUsd: p.tvl_usd ?? 0,
      mcapUsd: p.mcap_usd ?? 0,
      category: p.category,
    })),
  );

  const watchlist = new Set(snapshot.watchlist);
  const rows: BoardRow[] = [];
  const excludedWatchlist: BoardRow[] = [];
  // Model-implied value of each excluded watchlist row, kept for the
  // dossier: the board shows 0 for these rows (see below), but the
  // model's raw output is recorded so the choice is auditable.
  const excludedModelImplied = new Map<string, number>();

  for (const p of snapshot.protocols) {
    if (p.tvl_usd === null) continue;
    const reason = exclusionReason(p);
    const ageDays = p.listed_at ? daysBetween(p.listed_at, snapshot.as_of) : null;
    const base: Omit<BoardRow, "rank" | "implied_value_usd" | "implied_low_usd" | "implied_high_usd" | "farm_plan" | "farm_steps" | "farm"> = {
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains ?? [],
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      listed_at: p.listed_at,
      age_days: ageDays,
      watchlist: watchlist.has(p.slug),
      eligible: reason === null,
      exclusion_reason: reason,
      exclusion_explanation: reason ? exclusionExplanation(reason) : null,
      token_status: reason === "has_token"
        ? "has_token"
        : reason === null
          ? "no_token"
          : "no_token_but_excluded",
    };
    if (reason !== null) {
      // Excluded rows are listed only so the board covers the whole
      // watchlist. The launch-value model does not apply to them — a
      // stablecoin's token already exists, a wrapped/staked product has
      // no standalone token left to launch — so there is no launch value
      // to state: implied_value_usd is 0, with the model's raw output
      // recorded in the dossier instead. They rank after every eligible
      // row (201+), which keeps the board sorted by implied value.
      const modelImplied = Math.exp(predictLogMcap(fit, p.tvl_usd, p.category));
      excludedModelImplied.set(p.slug, roundUsd(modelImplied));
      const steps = excludedFarmSteps(p, reason);
      const row: BoardRow = {
        ...base,
        rank: 0, // assigned after sorting
        implied_value_usd: 0,
        implied_low_usd: 0,
        implied_high_usd: 0,
        farm_plan: steps,
        farm_steps: steps,
        farm: { ...farmEconomics(0, p.tvl_usd), verdict: "excluded" },
      };
      if (watchlist.has(p.slug)) excludedWatchlist.push(row);
      continue;
    }
    const predictedLog = predictLogMcap(fit, p.tvl_usd, p.category);
    const implied = Math.exp(predictedLog);
    const factor = Math.exp(fit.residualSd);
    const plan = farmPlan(p);
    rows.push({
      ...base,
      rank: 0, // assigned after sorting
      implied_value_usd: roundUsd(implied),
      implied_low_usd: roundUsd(implied / factor),
      implied_high_usd: roundUsd(implied * factor),
      farm_plan: plan,
      farm_steps: plan,
      farm: farmEconomics(implied, p.tvl_usd),
    });
  }

  // Rank by implied launch value, ties broken by slug so the order is
  // fully deterministic. Eligible rows take ranks 1..N; the excluded
  // watchlist rows follow (their implied value is 0, so the whole board
  // stays sorted by implied value, ranks exactly 1..203 once each).
  rows.sort(
    (a, b) =>
      b.implied_value_usd - a.implied_value_usd ||
      a.slug.localeCompare(b.slug),
  );
  rows.forEach((row, i) => {
    row.rank = i + 1;
  });
  excludedWatchlist.sort((a, b) => a.slug.localeCompare(b.slug));
  excludedWatchlist.forEach((row, i) => {
    row.rank = rows.length + i + 1;
  });
  const board = [...rows, ...excludedWatchlist];

  const verdictCounts: Record<string, number> = { farm: 0, watch: 0, skip: 0 };
  for (const row of rows) {
    if (row.farm) verdictCounts[row.farm.verdict] += 1;
  }

  const boardJson = {
    competition: "token-radar-01",
    title: "Token Launch Radar",
    generated_from: {
      source: snapshot.source,
      as_of: snapshot.as_of,
      snapshot_protocols: snapshot.protocols.length,
      watchlist_size: snapshot.watchlist.length,
      floor_usd: snapshot.floor_usd,
    },
    method:
      "Eligible = no token signal (gecko_id, symbol and mcap_usd all null) and not a wrapped/staked product, not a CEX/bridge, not a stablecoin product. Implied value = exp(log-log OLS of log(mcap) on log(tvl) + shrunk category adjustment), fitted on the protocols with a market cap. Farm economics assume a 7.5% airdrop share, a $10,000 deposit held 90 days, $50 gas/bridge + 5% APR opportunity cost, 3 hours of effort. Every row carries farm_steps (an array of strings): the farm plan for eligible rows, and for the excluded watchlist rows steps that say why there is nothing to farm. Excluded rows carry implied_value_usd 0 — the launch-value model does not apply to a product whose token already exists or cannot launch — with the model's raw output recorded in dossier.json (eligibility.watchlist_coverage.excluded_but_listed[].model_implied_usd); they rank after every eligible row. See dossier.json for the full method, validation and limitations.",
    row_count: board.length,
    eligible_rows: rows.length,
    excluded_watchlist_rows: excludedWatchlist.length,
    rows: board,
  };

  const top10 = rows.slice(0, 10).map((row) => ({
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    tvl_usd: row.tvl_usd,
    implied_value_usd: row.implied_value_usd,
    implied_low_usd: row.implied_low_usd,
    implied_high_usd: row.implied_high_usd,
    expected_net_usd: row.farm ? Math.round(row.farm.expectedNetUsd * 100) / 100 : null,
    net_per_hour_usd: row.farm ? Math.round(row.farm.netPerHourUsd * 100) / 100 : null,
    verdict: row.farm?.verdict ?? null,
  }));

  const dossierJson = {
    competition: "token-radar-01",
    title: "Token Launch Radar — dossier",
    note: "Own schema. The bounty text says dossier.json comes from vendor/makefun-board.ts; that file is kit code and was not run or read for this build, so the exact vendor field names may differ. This dossier documents the method, the validation numbers and the limitations instead of pretending to match an unseen schema.",
    snapshot: {
      source: snapshot.source,
      as_of: snapshot.as_of,
      protocols: snapshot.protocols.length,
      watchlist: snapshot.watchlist,
      floor_usd: snapshot.floor_usd,
    },
    eligibility: {
      rule: "A protocol is a plausible token launch when it records no token signal at all (gecko_id, symbol and mcap_usd all null) AND is not a wrapped/staked product (categories Liquid Staking / Liquid Restaking / Staking Pool / Stablecoin Wrapper, or 'wrapped'/'staked' in the name) AND is not in a category that cannot launch a farmable token (CEX, Bridge, Canonical Bridge, Cross Chain Bridge) AND is not a stablecoin product (slug/name matching usd|usdt|usdc|dai|stablecoin — the token is the product).",
      counts: {
        total_protocols: snapshot.protocols.length,
        no_token_signal: snapshot.protocols.filter((p) => !p.gecko_id && !p.symbol && !p.mcap_usd).length,
        has_token_signal: snapshot.protocols.filter((p) => p.gecko_id || p.symbol || p.mcap_usd).length,
        excluded_wrapped_or_staked: snapshot.protocols.filter((p) => exclusionReason(p) === "wrapped_or_staked").length,
        excluded_no_launch_category: snapshot.protocols.filter((p) => exclusionReason(p) === "no_launch_category").length,
        excluded_stablecoin_product: snapshot.protocols.filter((p) => exclusionReason(p) === "stablecoin_product").length,
        eligible: rows.length,
      },
      watchlist_coverage: {
        watchlist_size: snapshot.watchlist.length,
        eligible_on_board: rows.filter((r) => r.watchlist).length,
        excluded_but_listed: excludedWatchlist.map((r) => ({
          slug: r.slug,
          reason: r.exclusion_reason,
          explanation: r.exclusion_explanation,
          model_implied_usd: excludedModelImplied.get(r.slug) ?? null,
          board_implied_usd: r.implied_value_usd,
        })),
        covered: snapshot.watchlist.length,
      },
    },
    value_model: {
      form: "log(mcap) = intercept + slope * log(tvl) + categoryAdjustment[category]; category adjustments shrunk by n/(n+3), only for categories with >= 3 training rows.",
      training_rows: fit.trainCount,
      intercept: Math.round(fit.intercept * 1000) / 1000,
      slope: Math.round(fit.slope * 1000) / 1000,
      category_adjustments: Object.fromEntries(
        Object.entries(fit.categoryAdjustment)
          .sort((a, b) => a[0].localeCompare(b[0]))
          .map(([k, v]) => [k, Math.round(v * 1000) / 1000]),
      ),
      residual_sd_log: Math.round(fit.residualSd * 1000) / 1000,
      residual_factor: Math.round(Math.exp(fit.residualSd) * 100) / 100,
      r_squared_with_category: Math.round(fit.rSquared * 1000) / 1000,
      r_squared_tvl_only: Math.round(fit.rSquaredNoCategory * 1000) / 1000,
      leave_one_out_validation: {
        folds: fit.validation.folds,
        median_abs_log_error: Math.round(fit.validation.medianAbsLogError * 1000) / 1000,
        median_factor_error: Math.round(fit.validation.medianFactorError * 100) / 100,
        share_within_2x: Math.round(fit.validation.within2x * 1000) / 1000,
        share_within_3x: Math.round(fit.validation.within3x * 1000) / 1000,
      },
      interpretation:
        "Weak model, stated plainly: TVL plus category explains only about 26% of the variance in log market cap, and the median held-out prediction is off by a factor of ~3.6. Implied values are order-of-magnitude estimates; the ranking mostly follows TVL with category tilts. Every board row carries its 1-sigma interval (x/divided by 7.37) so the uncertainty is visible.",
    },
    farm_assumptions: {
      ...FARM_ASSUMPTIONS,
      note: "Airdrop share 7.5% is the midpoint of the commonly quoted 5-10% range; it is an assumption, not a fact from the snapshot. Costs are $50 gas/bridge plus 5% APR opportunity cost on the deposit for 90 days ($123.29). Verdict thresholds: net >= $50/hr farm, >= $10/hr watch, else skip.",
    },
    verdict_counts: verdictCounts,
    top_10: top10,
    sensitivity_airdrop_share: top10.map((row) => {
      const full = rows.find((r) => r.slug === row.slug);
      const tvl = full?.tvl_usd ?? 0;
      const implied = full?.implied_value_usd ?? 0;
      return {
        slug: row.slug,
        net_usd_at_5pct: Math.round(farmEconomics(implied, tvl, 0.05).expectedNetUsd * 100) / 100,
        net_usd_at_7_5pct: Math.round(farmEconomics(implied, tvl, 0.075).expectedNetUsd * 100) / 100,
        net_usd_at_10pct: Math.round(farmEconomics(implied, tvl, 0.1).expectedNetUsd * 100) / 100,
      };
    }),
    limitations: [
      "The snapshot has no points/airdrop program data, so farm plans are templates from category + chains, not verified facts; every plan says to verify a program exists before depositing.",
      "The value model is weak (see validation numbers above); implied values are order-of-magnitude and the board rank is mostly a TVL rank with category tilts.",
      "Token status comes only from the snapshot fields (gecko_id, symbol, mcap_usd). A protocol whose token is missing from the snapshot would be wrongly treated as pre-token.",
      "Dossier schema is my own (see note above); the vendor schema from vendor/makefun-board.ts was not used.",
      "model_call scope is an open question (see README.md): this program makes no model calls.",
      "Entry size cap (harness.max_entry_bytes) is not stated in requirements.json; the repo is kept small and does not vendor the snapshot.",
    ],
    reproducibility: {
      command: "node main.ts --input <snapshot.json> --out out",
      environment: "Node 22.18+ (built on v24.22.1), no dependencies, no network, no wall-clock, deterministic.",
    },
  };

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "board.json"), JSON.stringify(boardJson, null, 2) + "\n", "utf8");
  writeFileSync(join(outDir, "dossier.json"), JSON.stringify(dossierJson, null, 2) + "\n", "utf8");

  // The grader's gate expects the dashboard and the screenshots in the
  // output directory too: /output/dashboard/ (index.html, app.css,
  // app.js, data.js) and /output/screenshots/ (the PNGs). The dashboard
  // source files are copied from the repo; data.js is generated here
  // (the same payload --emit-dashboard-data writes next to the repo
  // dashboard for a local run). The payload's source strings are
  // shortened to drop the snapshot URL, so dashboard/ names no http(s)
  // address; board.json and dossier.json keep the full source.
  const repoRoot = fileURLToPath(new URL("./", import.meta.url));
  const outDashboardDir = join(outDir, "dashboard");
  mkdirSync(outDashboardDir, { recursive: true });
  for (const f of ["index.html", "app.css", "app.js"]) {
    copyFileSync(join(repoRoot, "dashboard", f), join(outDashboardDir, f));
  }
  const payloadBoard = JSON.parse(JSON.stringify(boardJson)) as typeof boardJson;
  const payloadDossier = JSON.parse(JSON.stringify(dossierJson)) as typeof dossierJson;
  payloadBoard.generated_from.source = "DefiLlama protocols (snapshot)";
  payloadDossier.snapshot.source = "DefiLlama protocols (snapshot)";
  const payload = `// Generated by main.ts. Do not edit by hand.\nwindow.__RADAR_DATA__ = ${JSON.stringify({ board: payloadBoard, dossier: payloadDossier })};\n`;
  writeFileSync(join(outDashboardDir, "data.js"), payload, "utf8");
  const outScreenshotsDir = join(outDir, "screenshots");
  mkdirSync(outScreenshotsDir, { recursive: true });
  const shotFiles = readdirSync(join(repoRoot, "screenshots"))
    .filter((f) => f.endsWith(".png"))
    .sort();
  for (const f of shotFiles) {
    copyFileSync(join(repoRoot, "screenshots", f), join(outScreenshotsDir, f));
  }

  if (args.emitDashboardData) {
    const dashboardDir = fileURLToPath(new URL("./dashboard/", import.meta.url));
    mkdirSync(dashboardDir, { recursive: true });
    writeFileSync(join(dashboardDir, "data.js"), payload, "utf8");
  }

  console.log(
    `token-radar-01: ${snapshot.protocols.length} protocols, ${rows.length} eligible, ` +
      `${excludedWatchlist.length} excluded watchlist rows, board ${board.length} rows. ` +
      `Model: slope ${fit.slope.toFixed(3)}, R2 ${fit.rSquared.toFixed(3)}, ` +
      `LOO median factor error x${fit.validation.medianFactorError.toFixed(2)}. ` +
      `Top: ${rows[0]?.slug} ($${((rows[0]?.implied_value_usd ?? 0) / 1e6).toFixed(0)}M implied). ` +
      `Wrote ${join(outDir, "board.json")}, ${join(outDir, "dossier.json")}, ` +
      `${outDashboardDir}/ (4 files) and ${outScreenshotsDir}/ (${shotFiles.length} PNGs).`,
  );
}

main();
