// model.ts — value model for the token launch radar.
//
// Fitted on the protocols in the sealed snapshot that DO have a market cap:
//   log(mcap) = intercept + slope * log(tvl) + categoryAdjustment[category]
// Category adjustments are shrunk toward zero by n / (n + 3) and only
// computed for categories with at least 3 training rows, so a category
// with one or two tokens cannot swing the prediction.
//
// Everything here is plain arithmetic: no dependencies, no network, no
// randomness, no wall-clock. The same input always produces the same fit.
//
// Honest limits (measured, not asserted): on this snapshot the model
// explains only ~29% of the variance in log market cap (R^2 with the
// category adjustment), and leave-one-out validation puts the median
// prediction error at roughly x3.3. Implied values are order-of-magnitude
// estimates. The dossier reports the measured numbers; nothing here
// pretends the model is precise.

export interface TrainingRow {
  tvlUsd: number;
  mcapUsd: number;
  category: string;
}

export interface ModelFit {
  intercept: number;
  slope: number;
  categoryAdjustment: Record<string, number>;
  residualSd: number;
  rSquared: number;
  rSquaredNoCategory: number;
  trainCount: number;
  validation: {
    medianAbsLogError: number;
    medianFactorError: number;
    within2x: number;
    within3x: number;
    folds: number;
  };
}

const MIN_CATEGORY_ROWS = 3;
const SHRINKAGE_PRIOR = 3;

function solveLinear(matrix: number[][], rhs: number[]): number[] {
  // Gaussian elimination with partial pivoting. Small (2x2 here), exact.
  const n = rhs.length;
  const m = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(m[r][col]) > Math.abs(m[pivot][col])) pivot = r;
    }
    const tmp = m[col];
    m[col] = m[pivot];
    m[pivot] = tmp;
    const div = m[col][col];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = m[r][col] / div;
      for (let c = col; c <= n; c++) m[r][c] -= factor * m[col][c];
    }
  }
  return m.map((row, i) => row[n] / row[i]);
}

function fitGlobal(rows: TrainingRow[]): { intercept: number; slope: number } {
  // Ordinary least squares for y = a + b*x on log scales, via normal equations.
  const xs = rows.map((r) => Math.log(r.tvlUsd));
  const ys = rows.map((r) => Math.log(r.mcapUsd));
  const n = rows.length;
  const sx = xs.reduce((s, v) => s + v, 0);
  const sy = ys.reduce((s, v) => s + v, 0);
  const sxx = xs.reduce((s, v) => s + v * v, 0);
  const sxy = xs.reduce((s, v, i) => s + v * ys[i], 0);
  const [intercept, slope] = solveLinear(
    [
      [n, sx],
      [sx, sxx],
    ],
    [sy, sxy],
  );
  return { intercept, slope };
}

function categoryAdjustments(
  rows: TrainingRow[],
  intercept: number,
  slope: number,
): Record<string, number> {
  const sums: Record<string, { total: number; count: number }> = {};
  for (const row of rows) {
    const residual =
      Math.log(row.mcapUsd) - (intercept + slope * Math.log(row.tvlUsd));
    const entry = sums[row.category] ?? { total: 0, count: 0 };
    entry.total += residual;
    entry.count += 1;
    sums[row.category] = entry;
  }
  const out: Record<string, number> = {};
  for (const [category, entry] of Object.entries(sums)) {
    if (entry.count < MIN_CATEGORY_ROWS) continue;
    // Shrink toward zero: a category's mean residual counts as
    // count / (count + prior) of itself.
    out[category] =
      (entry.total / entry.count) *
      (entry.count / (entry.count + SHRINKAGE_PRIOR));
  }
  return out;
}

export function predictLogMcap(
  fit: Pick<ModelFit, "intercept" | "slope" | "categoryAdjustment">,
  tvlUsd: number,
  category: string,
): number {
  return (
    fit.intercept +
    fit.slope * Math.log(tvlUsd) +
    (fit.categoryAdjustment[category] ?? 0)
  );
}

export function fitModel(rows: TrainingRow[]): ModelFit {
  const train = rows.filter(
    (r) =>
      Number.isFinite(r.tvlUsd) &&
      r.tvlUsd > 0 &&
      Number.isFinite(r.mcapUsd) &&
      r.mcapUsd > 0,
  );
  const { intercept, slope } = fitGlobal(train);
  const categoryAdjustment = categoryAdjustments(train, intercept, slope);

  const ys = train.map((r) => Math.log(r.mcapUsd));
  const meanY = ys.reduce((s, v) => s + v, 0) / ys.length;
  const totalSs = ys.reduce((s, v) => s + (v - meanY) * (v - meanY), 0);

  const residualsNoCat = train.map(
    (r) => Math.log(r.mcapUsd) - (intercept + slope * Math.log(r.tvlUsd)),
  );
  const ssNoCat = residualsNoCat.reduce((s, v) => s + v * v, 0);
  const residuals = train.map(
    (r) => Math.log(r.mcapUsd) - predictLogMcap({ intercept, slope, categoryAdjustment }, r.tvlUsd, r.category),
  );
  const ss = residuals.reduce((s, v) => s + v * v, 0);
  const residualSd = Math.sqrt(ss / Math.max(1, train.length - 1));

  // Leave-one-out validation: refit the whole model (global fit + category
  // adjustments) without each row in turn, then predict the held-out row.
  // This is the honest error measure; the in-sample R^2 is optimistic.
  const looErrors: number[] = [];
  for (let i = 0; i < train.length; i++) {
    const rest = train.filter((_, j) => j !== i);
    const fold = fitGlobal(rest);
    const foldAdj = categoryAdjustments(rest, fold.intercept, fold.slope);
    const held = train[i];
    const predicted = predictLogMcap(
      { intercept: fold.intercept, slope: fold.slope, categoryAdjustment: foldAdj },
      held.tvlUsd,
      held.category,
    );
    looErrors.push(Math.abs(Math.log(held.mcapUsd) - predicted));
  }
  looErrors.sort((a, b) => a - b);
  const medianAbsLogError =
    looErrors.length % 2 === 1
      ? looErrors[(looErrors.length - 1) / 2]
      : (looErrors[looErrors.length / 2 - 1] + looErrors[looErrors.length / 2]) / 2;

  return {
    intercept,
    slope,
    categoryAdjustment,
    residualSd,
    rSquared: 1 - ss / totalSs,
    rSquaredNoCategory: 1 - ssNoCat / totalSs,
    trainCount: train.length,
    validation: {
      medianAbsLogError,
      medianFactorError: Math.exp(medianAbsLogError),
      within2x:
        looErrors.filter((e) => e < Math.log(2)).length / looErrors.length,
      within3x:
        looErrors.filter((e) => e < Math.log(3)).length / looErrors.length,
      folds: looErrors.length,
    },
  };
}
