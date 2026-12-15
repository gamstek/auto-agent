import { kernelResponse, type Kernel } from '../sicope/kernel';
import type { Point } from '../isotherm';
import { setImmediate } from 'node:timers/promises';
import { fitSplineGrid } from './spline-grid';
import { inReportRange } from './report-range';

export const nldftMethod = 'g12-kernel-discrete-nnls-v1';

const norm = (values: ArrayLike<number>) => Math.sqrt(dot(values, values));
function dot(a: ArrayLike<number>, b: ArrayLike<number>) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
}

// Accelerated projected gradient for 1/2 x' H x - b' x with x >= 0.
async function solve(h: Float64Array[], b: Float64Array, signal?: AbortSignal) {
  const l = Math.max(...h.map((row) => row.reduce((sum, x) => sum + Math.abs(x), 0)));
  if (!l) throw new Error('模型核在选定区间内没有有效响应。');
  const tolerance = Math.max(...b.map(Math.abs)) * 2e-6;
  let current = new Float64Array(b.length);
  const y = new Float64Array(b.length);
  let next = new Float64Array(b.length);
  let momentum = 1;
  let iteration = 0;
  let converged = false;
  for (; iteration < 12_000; iteration++) {
    if (iteration % 128 === 0) await setImmediate(undefined, { signal });
    let restart = 0;
    for (let j = 0; j < b.length; j++) {
      next[j] = Math.max(0, y[j] - (dot(h[j], y) - b[j]) / l);
      restart += (y[j] - next[j]) * (next[j] - current[j]);
    }
    const t = restart > 0 ? 1 : (1 + Math.sqrt(1 + 4 * momentum ** 2)) / 2;
    const boost = restart > 0 ? 0 : (momentum - 1) / t;
    for (let j = 0; j < b.length; j++) y[j] = next[j] + boost * (next[j] - current[j]);
    momentum = t;
    [current, next] = [next, current];
    if (iteration % 32 === 0) {
      let kkt = 0;
      for (let j = 0; j < b.length; j++) {
        const g = dot(h[j], current) - b[j];
        kkt = Math.max(kkt, current[j] > 0 ? Math.abs(g) : Math.max(-g, 0));
      }
      if (kkt <= tolerance) {
        converged = true;
        break;
      }
    }
  }
  return { current, converged, iterations: Math.min(iteration + 1, 12_000) };
}

export async function fitNldft(
  kernel: Kernel,
  points: Point[],
  options: {
    minPP0?: number;
    maxPP0?: number;
    lambda?: number;
    scanLambda?: number;
    gridStart?: 'gas' | 'kernel';
    pointSelection?: 'measured' | 'opt';
    poreWidthEdgesNm?: number[];
    signal?: AbortSignal;
  } = {},
) {
  if (
    options.scanLambda !== undefined &&
    (options.lambda !== undefined || options.pointSelection !== 'opt')
  )
    throw new Error('追加扫描参数仅适用于未固定 λ 的 OPT。');
  if (options.gridStart && options.pointSelection !== 'opt')
    throw new Error('孔宽网格起点仅适用于 OPT。');
  const selectedPoints = points.filter(
    (p) =>
      p.pp0 > 0 &&
      p.uptake > 0 &&
      Number.isFinite(p.uptake) &&
      inReportRange(p.pp0, options.minPP0 ?? 0, options.maxPP0 ?? 1),
  );
  const sourcePoints = selectedPoints.filter(
    (p) => p.pp0 >= kernel.pressures[0] && p.pp0 <= kernel.pressures.at(-1)!,
  );
  if (
    new Set(sourcePoints.map((point) => point.pp0)).size < 3 ||
    !sourcePoints.some((p) => p.uptake > 0)
  ) {
    throw new Error('模型核与实测数据的重叠区间须有至少三个不同压力点和正吸附量。');
  }
  if (options.pointSelection === 'opt') {
    const selected = selectedPoints;
    if (options.lambda === 0) throw new Error('OPT 要求正的 λ，不能将 log10(λ) 直接作为 λ。');
    if (selected.length < 3) throw new Error('OPT 选点至少需要三个有效实测点。');
    // Explicit desorption fits run from high to low, unlike G12 adsorption.
    const descending = selected.every((p, i) => !i || p.pp0 < selected[i - 1].pp0);
    const grid = resampleGrid(descending ? [...selected].reverse() : selected, kernel.pressures);
    if (grid.length < 3) throw new Error('实测区间内不足三个核压力网格点。');
    const fit = await fitSplineGrid(
      kernel,
      grid,
      selected,
      options.lambda,
      options.signal,
      options.poreWidthEdgesNm,
      options.scanLambda,
      options.gridStart,
    );
    return {
      ...fit,
      sourcePointCount: points.length,
      omittedPoints: points.length - selected.length,
    };
  }
  const measured = sourcePoints;
  const a = measured.map((p) => kernelResponse(kernel, p.pp0));
  const n = kernel.widths.length;
  const m = a.length;
  if (m > 2000) throw new Error('拟合数据超过 2000 点，请缩小压力范围。');
  const scale2 = a.reduce((sum, row) => sum + dot(row, row), 0) / (m * n);
  if (!Number.isFinite(scale2) || scale2 <= 0) throw new Error('模型核没有可用的有限吸附响应。');
  const h = Array.from({ length: n }, () => new Float64Array(n));
  const b = new Float64Array(n);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      b[j] += a[i][j] * measured[i].uptake;
      for (let k = 0; k <= j; k++) h[j][k] += a[i][j] * a[i][k];
    }
  }
  for (let j = 0; j < n; j++) {
    b[j] /= m * scale2;
    for (let k = 0; k <= j; k++) h[k][j] = h[j][k] /= m * scale2;
  }
  // Smooth the discrete bin contributions within a geometry, not across geometry boundaries.
  const neighbors = kernel.widths
    .slice(1, kernel.poreColumnCount)
    .flatMap((_, j) => (kernel.geometryCodes?.[j] !== kernel.geometryCodes?.[j + 1] ? [] : [j]));
  const lambdas =
    options.lambda === undefined ? [0.0001, 0.001, 0.01, 0.1, 1, 10] : [options.lambda];
  const candidates = [];
  for (const lambda of lambdas) {
    const matrix = h.map((row) => row.slice());
    for (const j of neighbors) {
      matrix[j][j] += lambda;
      matrix[j + 1][j + 1] += lambda;
      matrix[j][j + 1] -= lambda;
      matrix[j + 1][j] -= lambda;
    }
    const solved = await solve(matrix, b, options.signal);
    const fitted = a.map((row) => dot(row, solved.current));
    const rmse = norm(fitted.map((value, i) => value - measured[i].uptake)) / Math.sqrt(m);
    const roughness = norm(neighbors.map((j) => solved.current[j + 1] - solved.current[j]));
    candidates.push({ ...solved, lambda, fitted, rmse, roughness });
  }
  // Select the corner of the sampled log residual–roughness curve.
  const eligible = candidates.filter((c) => c.converged);
  let selected = eligible[0] ?? candidates[0];
  let best = 0;
  for (let i = 1; i < eligible.length - 1; i++) {
    const [p, q, r] = eligible
      .slice(i - 1, i + 2)
      .map(({ rmse, roughness }) => [
        Math.log(Math.max(rmse, 1e-30)),
        Math.log(Math.max(roughness, 1e-30)),
      ]);
    const [ux, uy, vx, vy] = [q[0] - p[0], q[1] - p[1], r[0] - q[0], r[1] - q[1]];
    const curvature =
      (2 * Math.abs(ux * vy - uy * vx)) /
      (Math.hypot(ux, uy) * Math.hypot(vx, vy) * Math.hypot(ux + vx, uy + vy));
    if (curvature > best) {
      best = curvature;
      selected = eligible[i];
    }
  }
  let total = 0;
  return {
    method: nldftMethod,
    lambda: selected.lambda,
    selection: options.lambda !== undefined ? 'fixed' : best > 0 ? 'l-curve' : 'grid-fallback',
    converged: selected.converged,
    candidates: candidates.map(({ lambda, rmse, roughness, converged, iterations }) => ({
      lambda,
      rmse,
      roughness,
      converged,
      iterations,
    })),
    pointSelection: 'measured',
    sourcePointCount: points.length,
    omittedPoints: points.length - sourcePoints.length,
    rmse: selected.rmse,
    // Keep the external surface response in Ax, outside the physical bins.
    externalSurfaceCoefficient:
      kernel.poreColumnCount < n ? selected.current[kernel.poreColumnCount] : null,
    distribution: kernel.widths.slice(0, kernel.poreColumnCount).map((widthAngstrom, j) => ({
      widthAngstrom,
      ...(kernel.geometryCodes && { geometryCode: kernel.geometryCodes[j] }),
      poreVolumeCm3G: selected.current[j],
      cumulativeCm3G: (total += selected.current[j]),
    })),
    totalPoreVolumeCm3G: total,
    fit: measured.map((point, i) => ({
      ...point,
      fitted: selected.fitted[i],
      residual: point.uptake - selected.fitted[i],
    })),
  };
}

// Interpolate only inside bracketing measurements. Segment weights use the
// measured pressure coordinate, not the regularization parameter or bin width.
function resampleGrid(points: Point[], grid: number[]) {
  // Keep instrument acquisition order, including low-pressure reversals.
  if (points.some((p, i) => i > 0 && p.pp0 === points[i - 1].pp0))
    throw new Error('自动网格选点需要可区分的实测相对压力。');
  const s = points.slice(1).map((b, i) => (b.uptake - points[i].uptake) / (b.pp0 - points[i].pp0));
  const a = s[0],
    b = s[1],
    c = s.at(-2)!,
    d = s.at(-1)!;
  const slopes = [3 * a - 2 * b, 2 * a - b, ...s, 2 * d - c, 3 * d - 2 * c];
  const weight = (a: number, b: number) => Math.abs(a - b) + Math.abs(a + b) / 2;
  const deriv = points.map((_, i) => {
    const l = weight(slopes[i], slopes[i + 1]),
      r = weight(slopes[i + 2], slopes[i + 3]);
    return l + r ? (r * slopes[i + 1] + l * slopes[i + 2]) / (l + r) : 0;
  });
  return grid
    .flatMap((pp0) => {
      const j = points.findIndex(
        (p, i) => p.pp0 <= pp0 && i + 1 < points.length && pp0 <= points[i + 1].pp0,
      );
      if (j < 0) return [];
      const a = points[j],
        b = points[j + 1],
        dx = b.pp0 - a.pp0,
        t = (pp0 - a.pp0) / dx,
        u = 1 - t;
      return {
        pp0,
        uptake:
          (1 + 2 * t) * u * u * a.uptake +
          t * t * (3 - 2 * t) * b.uptake +
          dx * t * u * (u * deriv[j] - t * deriv[j + 1]),
      };
    })
    .filter((p) => Number.isFinite(p.uptake) && p.uptake >= 0);
}
