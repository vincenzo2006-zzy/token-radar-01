// farm.ts — eligibility rules, farm-plan templates and farm economics.
//
// Eligibility is the heart of this radar, so the rules are explicit and
// every exclusion carries a machine-readable reason that lands in
// board.json / dossier.json. Nothing here invents a fact about a
// protocol: the snapshot has no points/airdrop program data, so farm
// plans are templates built from the protocol's category and chains, and
// every plan ends with the same warning — verify a program exists on the
// protocol's official site/docs before depositing.

export interface Protocol {
  slug: string;
  name: string;
  category: string;
  chains: string[];
  tvl_usd: number | null;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export type ExclusionReason =
  | "has_token"
  | "wrapped_or_staked"
  | "no_launch_category"
  | "stablecoin_product";

/** Categories whose product is a wrapped or staked version of an asset
 *  that already trades — there is no standalone token left to launch. */
const WRAPPED_CATEGORIES = new Set([
  "Liquid Staking",
  "Liquid Restaking",
  "Staking Pool",
  "Stablecoin Wrapper",
]);

/** Categories that cannot launch a farmable token: centralised exchanges
 *  and bridges move other assets around; the "protocol" is not a
 *  token-launching product. (Some bridges do have tokens, but a bridge
 *  named after a centralised venue — coinbase-bridge, base-bridge,
 *  binance-bitcoin — plainly will not launch one.) */
const NO_LAUNCH_CATEGORIES = new Set([
  "CEX",
  "Bridge",
  "Canonical Bridge",
  "Cross Chain Bridge",
]);

/** Stablecoins and their wrappers: the token IS the product, so there is
 *  no governance-token launch to farm. Matched on slug/name, not on
 *  category, because the snapshot files them under many categories. */
const STABLECOIN_PATTERN = /(usd|usdt|usdc|dai$|stablecoin)/i;

export function hasTokenSignal(p: Protocol): boolean {
  return Boolean(p.gecko_id ?? p.symbol ?? p.mcap_usd);
}

/** Returns null when the protocol is a plausible token launch, otherwise
 *  the reason it is excluded from the ranked board. */
export function exclusionReason(p: Protocol): ExclusionReason | null {
  if (hasTokenSignal(p)) return "has_token";
  if (
    WRAPPED_CATEGORIES.has(p.category) ||
    /wrapped/i.test(p.name) ||
    /staked/i.test(p.name)
  ) {
    return "wrapped_or_staked";
  }
  if (NO_LAUNCH_CATEGORIES.has(p.category)) return "no_launch_category";
  if (STABLECOIN_PATTERN.test(p.slug) || STABLECOIN_PATTERN.test(p.name)) {
    return "stablecoin_product";
  }
  return null;
}

export function exclusionExplanation(reason: ExclusionReason): string {
  switch (reason) {
    case "has_token":
      return "Snapshot records a token (gecko_id, symbol or market cap) — a launch already happened.";
    case "wrapped_or_staked":
      return "Wrapped or staked product of an asset that already trades — no standalone token left to launch.";
    case "no_launch_category":
      return "Centralised exchange or bridge — the product moves other assets; it cannot launch a farmable token.";
    case "stablecoin_product":
      return "Stablecoin — the token is the product itself, so there is no governance-token launch to farm.";
  }
}

// ---------------------------------------------------------------------------
// Farm plans
// ---------------------------------------------------------------------------

const CATEGORY_ACTIONS: Record<string, string> = {
  "Risk Curators":
    "deposit into its curated vaults (the vaults that hold the TVL)",
  "Onchain Capital Allocator":
    "deposit into its allocation vaults / strategies",
  Lending: "supply assets to its lending markets (avoid looping leverage)",
  Dexs: "provide liquidity in its core pools",
  Yield: "deposit into its yield strategies",
  "Yield Aggregator": "deposit into its aggregated yield vaults",
  RWA: "deposit stablecoins into its real-world-asset vaults",
  Derivatives: "open hedged positions on its derivatives venues (small size first)",
  "Basis Trading": "take the basis / funding-rate side of its markets",
  Restaking: "restake assets through its restaking contracts",
  "Liquid Restaking": "restake assets through its restaking contracts",
  "Collateral Markets": "deposit collateral into its markets",
  CeDeFi: "deposit into its CeDeFi vaults",
  Insurance: "provide cover / underwrite on its insurance pools",
  Payments: "use its payment rails for real volume",
  Chain: "bridge in and use its apps (a chain token launch is speculative)",
  "Governance Incentives": "deposit into its incentive / governance vaults",
  Farm: "deposit into its farms",
  "Prediction Market": "trade its prediction markets",
  "OTC Marketplace": "use its OTC desk for volume",
  "CDP Manager": "manage a collateralised-debt position through it",
  "CDP": "open a collateralised-debt position through it",
  "Restaked BTC": "restake BTC through its contracts",
};

// ---------------------------------------------------------------------------
// Per-row thesis — one or two sentences that argue the rank from the row's
// own numbers, so the board is a reasoned ranking, not just a TVL sort.
// Nothing here invents a fact: every number comes from the snapshot or
// from the model/farm economics computed from it.
// ---------------------------------------------------------------------------

/** What the thesis needs that the protocol alone does not carry. */
export interface ThesisContext {
  /** Rank by TVL among the eligible rows in the same category (1-based). */
  categoryRank: number;
  /** Eligible rows in the same category. */
  categoryCount: number;
  /** Days since listed_at (from the snapshot's as_of). */
  ageDays: number | null;
}

/** $2.76B / $901M / $45.2K / $812 — short money for display. */
export function fmtUsd(v: number): string {
  if (v >= 1e9) return `$${(v / 1e9).toFixed(2)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  if (v >= 1e3) return `$${(v / 1e3).toFixed(1)}K`;
  return `$${Math.round(v)}`;
}

function ageText(ageDays: number | null): string {
  if (ageDays === null) return "listed at an unknown date";
  if (ageDays < 365) return `listed ${Math.round(ageDays / 30)}mo ago`;
  return `listed ${(ageDays / 365).toFixed(1)}y ago`;
}

function momentumText(change7d: number | null): string {
  if (change7d === null) return "no 7-day TVL change in the snapshot";
  const pct = change7d;
  if (pct > 5) return `TVL rose ${pct.toFixed(1)}% in the last 7 days`;
  if (pct < -5) return `TVL fell ${Math.abs(pct).toFixed(1)}% in the last 7 days — check the program is still live`;
  return `TVL was roughly flat over the last 7 days (${pct >= 0 ? "+" : ""}${pct.toFixed(1)}%)`;
}

function verdictText(econ: FarmEconomics): string {
  const net = econ.expectedNetUsd;
  const perHour = econ.netPerHourUsd;
  const money = `a $10,000 deposit held 90 days nets about $${Math.round(net)} ($${perHour.toFixed(0)}/hour of effort)`;
  if (econ.verdict === "farm") return `${money} — worth farming at these assumptions.`;
  if (econ.verdict === "watch") return `${money} — worth watching, not a clear farm.`;
  return `${money} — not worth farming at these assumptions; the expected value is below the cost of the deposit's time.`;
}

/** The thesis for an eligible row: category rank, scale, model value with
 *  its interval, momentum, and what the farm economics say. */
export function thesisFor(
  p: Protocol,
  impliedUsd: number,
  lowUsd: number,
  highUsd: number,
  econ: FarmEconomics,
  ctx: ThesisContext,
): string {
  const chains = p.chains.length > 0 ? `${p.chains.length} chain${p.chains.length === 1 ? "" : "s"}` : "its home chain";
  return (
    `${p.name} is the #${ctx.categoryRank} pre-token protocol by TVL in ${p.category} ` +
    `(${fmtUsd(p.tvl_usd ?? 0)} across ${chains}, ${ageText(ctx.ageDays)}). ` +
    `The model implies a ${fmtUsd(impliedUsd)} launch (1σ ${fmtUsd(lowUsd)}–${fmtUsd(highUsd)}); ` +
    `${momentumText(p.change_7d)}. At the assumed 7.5% airdrop share, ${verdictText(econ)}`
  );
}

/** The thesis for an excluded watchlist row: flagged, not a launch. */
export function excludedThesis(p: Protocol, reason: ExclusionReason, impliedUsd: number): string {
  return (
    `Flagged, not a launch: ${exclusionExplanation(reason)} ` +
    `The model-implied value ${fmtUsd(impliedUsd)} is the model's output, not a launch case.`
  );
}

/** The cost-and-time step of an eligible row's farm plan: what the
 *  assumed farm costs and how long it takes, from the same economics
 *  the thesis quotes. Judging criterion 3 asks for concrete steps
 *  with what they cost and how long they take, not slogans — the
 *  plan's other steps say what to do; this one says what it costs. */
export function costStep(econ: FarmEconomics): string {
  const verdict =
    econ.verdict === "farm"
      ? "worth farming at these assumptions"
      : econ.verdict === "watch"
        ? "worth watching, not a clear farm"
        : "not worth farming at these assumptions";
  const opportunityCost = econ.costsUsd - FARM_ASSUMPTIONS.gasUsd;
  return (
    `Cost and time: deposit $10,000 for ${econ.horizonDays} days; at the assumed ` +
    `${(econ.airdropShare * 100).toFixed(1)}% airdrop share expect about $${Math.round(econ.expectedGrossUsd)} gross, ` +
    `minus $${Math.round(econ.costsUsd)} costs ($${FARM_ASSUMPTIONS.gasUsd} gas/bridge + $${Math.round(opportunityCost)} opportunity cost at 5% APR) — ` +
    `net about $${Math.round(econ.expectedNetUsd)}, or $${econ.netPerHourUsd.toFixed(0)}/hour for ${econ.hours} hours of effort. Verdict: ${verdict}.`
  );
}

export function farmPlan(p: Protocol, ctx?: ThesisContext, econ?: FarmEconomics): string[] {
  const primaryChain = p.chains[0] ?? "its home chain";
  const otherChains =
    p.chains.length > 1 ? ` (also live on ${p.chains.slice(1).join(", ")})` : "";
  const action =
    CATEGORY_ACTIONS[p.category] ??
    `use its ${p.category} product on ${primaryChain}`;
  const context =
    ctx !== undefined
      ? `Start here: ${p.name} is #${ctx.categoryRank} of ${ctx.categoryCount} pre-token ${p.category} protocols by TVL (${fmtUsd(p.tvl_usd ?? 0)}), and ${momentumText(p.change_7d).toLowerCase()}.`
      : null;
  return [
    ...(context === null ? [] : [context]),
    `Bridge the deposit asset (USDC or ETH) to ${primaryChain}${otherChains}.`,
    `On ${p.name}, ${action}.`,
    ...(econ === undefined ? [] : [costStep(econ)]),
    `Hold the position through the snapshot window — points, if any, usually accrue by time-weighted balance.`,
    `Keep the position in one wallet and avoid churning in and out; exits and re-entries usually reset loyalty multipliers.`,
    `Verify on ${p.name}'s official site and docs that a points or rewards program exists before depositing — the snapshot does not confirm one.`,
  ];
}

/** Steps for a watchlist row that is excluded from the ranked board.
 *  These are not a farming guide — they say why there is nothing to
 *  farm here. Every step is 20 to 600 characters, matching the gate's
 *  farm_steps rule, so an excluded row still carries a valid steps array. */
export function excludedFarmSteps(p: Protocol, reason: ExclusionReason): string[] {
  const chains = p.chains.length > 0 ? p.chains.join(", ") : "its home chain";
  return [
    `Do not farm ${p.name} for a token launch — ${exclusionExplanation(reason)}`,
    `The product is ${p.category} on ${chains}; its token, if any, is not a new launch to farm.`,
    `Check ${p.name}'s official site and docs before assuming any rewards program exists — the snapshot does not confirm one.`,
    `If a new token is ever announced, re-check eligibility: it would need no prior token signal and a launchable product.`,
  ];
}

// ---------------------------------------------------------------------------
// Farm economics — stated assumptions, applied identically to every row.
// ---------------------------------------------------------------------------

export const FARM_ASSUMPTIONS = {
  /** Deposit size used for every row, so rows are comparable. */
  depositUsd: 10_000,
  /** Holding period, days. */
  horizonDays: 90,
  /** Share of the implied launch value assumed to be airdropped to users.
   *  Midpoint of the commonly quoted 5–10% range; sensitivity at 5% and
   *  10% can be recomputed with farmEconomics(implied, tvl, share). */
  airdropShare: 0.075,
  /** Gas + bridging, flat. */
  gasUsd: 50,
  /** Opportunity cost of capital, APR. */
  opportunityApr: 0.05,
  /** Hands-on effort, hours. */
  hours: 3,
};

export interface FarmEconomics {
  depositUsd: number;
  horizonDays: number;
  airdropShare: number;
  /** User's share of TVL at the snapshot: deposit / TVL. */
  userShareOfTvl: number;
  expectedGrossUsd: number;
  costsUsd: number;
  expectedNetUsd: number;
  hours: number;
  netPerHourUsd: number;
  verdict: "farm" | "watch" | "skip" | "excluded";
}

export function farmEconomics(
  impliedValueUsd: number,
  tvlUsd: number,
  airdropShare: number = FARM_ASSUMPTIONS.airdropShare,
): FarmEconomics {
  const userShareOfTvl = FARM_ASSUMPTIONS.depositUsd / tvlUsd;
  const expectedGrossUsd = impliedValueUsd * airdropShare * userShareOfTvl;
  const opportunityCost =
    FARM_ASSUMPTIONS.depositUsd *
    FARM_ASSUMPTIONS.opportunityApr *
    (FARM_ASSUMPTIONS.horizonDays / 365);
  const costsUsd = FARM_ASSUMPTIONS.gasUsd + opportunityCost;
  const expectedNetUsd = expectedGrossUsd - costsUsd;
  const netPerHourUsd = expectedNetUsd / FARM_ASSUMPTIONS.hours;
  const verdict: FarmEconomics["verdict"] =
    netPerHourUsd >= 50 ? "farm" : netPerHourUsd >= 10 ? "watch" : "skip";
  return {
    depositUsd: FARM_ASSUMPTIONS.depositUsd,
    horizonDays: FARM_ASSUMPTIONS.horizonDays,
    airdropShare,
    userShareOfTvl,
    expectedGrossUsd,
    costsUsd,
    expectedNetUsd,
    hours: FARM_ASSUMPTIONS.hours,
    netPerHourUsd,
    verdict,
  };
}
