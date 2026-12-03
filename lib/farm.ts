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

export function farmPlan(p: Protocol): string[] {
  const primaryChain = p.chains[0] ?? "its home chain";
  const otherChains =
    p.chains.length > 1 ? ` (also live on ${p.chains.slice(1).join(", ")})` : "";
  const action =
    CATEGORY_ACTIONS[p.category] ??
    `use its ${p.category} product on ${primaryChain}`;
  return [
    `Bridge the deposit asset (USDC or ETH) to ${primaryChain}${otherChains}.`,
    `On ${p.name}, ${action}.`,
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
