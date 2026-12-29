import type { Kernel } from '../sicope/kernel';
import type { Point } from '../isotherm';
import { stpVolumePerMmol } from '../isotherm';
import { setImmediate } from 'node:timers/promises';
import { regularizationScan } from './regularization';
import { defaultPoreEdgesNm } from './pore-bands';

// Reconstruct density per log-width with 70 nonnegative cubic spline weights.
// Physical lambda multiplies integrated spline curvature, without column normalization.
const N = 70,
  segments = N + 3,
  sub = 5;
const basis = (u: number) => [
  (1 - u) ** 3 / 6,
  (4 - 6 * u * u + 3 * u ** 3) / 6,
  (1 + 3 * u + 3 * u * u - 3 * u ** 3) / 6,
  u ** 3 / 6,
];
const second = (u: number) => [1 - u, -2 + 3 * u, 1 - 3 * u, u];
const dot = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const matrix = () => Array.from({ length: N }, () => new Float64Array(N));

function curveAt(k: Kernel, j: number, p: number) {
  const c = k.curves[j];
  const s = c.jump !== null && p >= c.jump ? c.right : c.left;
  if (p <= s[0].pp0) return s[0].uptake;
  if (p >= s.at(-1)!.pp0) return s.at(-1)!.uptake;
  let lo = 0,
    hi = s.length - 1;
  while (hi - lo > 1) {
    const m = (hi + lo) >> 1;
    if (s[m].pp0 <= p) lo = m;
    else hi = m;
  }
  const a = s[lo],
    b = s[hi];
  return a.uptake + ((b.uptake - a.uptake) * (p - a.pp0)) / (b.pp0 - a.pp0);
}

// NNLS on a positive definite regularized normal matrix. Solve the passive
// subset by Cholesky, stepping back to the boundary if a weight becomes negative.
function nnls(
  h: Float64Array[],
  b: Float64Array,
  residual: (ix: number[], z: Float64Array) => Float64Array,
) {
  const x = new Float64Array(N),
    active = new Set<number>();
  for (let iter = 0; iter < 8 * N * N; iter++) {
    let best = Math.max(1, ...b.map(Math.abs)) * (128 * Number.EPSILON),
      enter = -1;
    for (let j = 0; j < N; j++)
      if (!active.has(j)) {
        const g = b[j] - dot(h[j], x);
        if (g > best) {
          best = g;
          enter = j;
        }
      }
    if (enter === -1) return { x, iterations: iter, converged: true };
    active.add(enter);
    for (let inner = 0; inner <= N; inner++) {
      const ix = [...active],
        l = ix.map(() => new Float64Array(ix.length)),
        z = Float64Array.from(ix, (j) => b[j]);
      for (let i = 0; i < ix.length; i++) {
        for (let j = 0; j <= i; j++) {
          let v = h[ix[i]][ix[j]];
          for (let q = 0; q < j; q++) v -= l[i][q] * l[j][q];
          if (i === j && !(v > 0)) throw new Error('样条正规方程奇异，请指定正的正则化参数。');
          l[i][j] = i === j ? Math.sqrt(v) : v / l[j][j];
        }
        for (let j = 0; j < i; j++) z[i] -= l[i][j] * z[j];
        z[i] /= l[i][i];
      }
      for (let i = ix.length - 1; i >= 0; i--) {
        for (let j = i + 1; j < ix.length; j++) z[i] -= l[j][i] * z[j];
        z[i] /= l[i][i];
      }
      // Normal equations lose accuracy for nearby kernel columns at small λ.
      // Refine on the original observations, reusing the passive Cholesky factor.
      if (z.every((v) => v > 0)) {
        const delta = residual(ix, z);
        for (let i = 0; i < ix.length; i++) {
          for (let j = 0; j < i; j++) delta[i] -= l[i][j] * delta[j];
          delta[i] /= l[i][i];
        }
        for (let i = ix.length - 1; i >= 0; i--) {
          for (let j = i + 1; j < ix.length; j++) delta[i] -= l[j][i] * delta[j];
          delta[i] /= l[i][i];
          z[i] += delta[i];
        }
      }
      if (z.every((v) => v > 0)) {
        ix.forEach((j, i) => {
          x[j] = z[i];
        });
        break;
      }
      let alpha = 1;
      ix.forEach((j, i) => {
        if (z[i] <= 0) alpha = Math.min(alpha, x[j] === 0 ? 0 : x[j] / (x[j] - z[i]));
      });
      ix.forEach((j, i) => {
        x[j] += alpha * (z[i] - x[j]);
        if (x[j] <= 1e-13) {
          x[j] = 0;
          active.delete(j);
        }
      });
    }
  }
  return { x, iterations: 8 * N * N, converged: false };
}

export async function fitSplineGrid(
  k: Kernel,
  obs: Point[],
  source: Point[],
  lambda: number | undefined,
  signal?: AbortSignal,
  edges = defaultPoreEdgesNm,
  scanLambda = 0.2,
  gridStart: 'gas' | 'kernel' = 'gas',
) {
  if (edges.some((e, i) => !Number.isFinite(e) || e <= (edges[i - 1] ?? 0)))
    throw new Error('孔宽分段边界必须严格递增。');
  const lo = Math.min(...source.map((p) => p.pp0)),
    hi = Math.max(...source.map((p) => p.pp0));
  const firstTransition = k.transitions
    .slice(0, k.poreColumnCount)
    .findIndex((p) => p >= lo && p <= hi);
  if (firstTransition < 0)
    throw new Error('所选压力范围未覆盖模型孔宽跃迁边界，无法报告孔径分布。');
  const first = Math.max(0, firstTransition - 1);
  let last = k.poreColumnCount - 1;
  while (last > firstTransition && !(k.transitions[last] >= lo && k.transitions[last] <= hi))
    last--;
  const minWidth =
    gridStart === 'kernel'
      ? k.widths[0]
      : ({ N2: 3, AR: 2.95, CO2: 3.23, H2: 2, O2: 2 }[k.gas] ?? 3);
  const start = Math.log(minWidth),
    end = Math.log(k.widths.at(-1)!),
    h = (end - start) / segments;
  const w = Array.from({ length: segments * sub + 1 }, (_, i) => Math.exp(start + (i * h) / sub));
  const curvature = matrix();
  for (let seg = 0; seg < segments; seg++)
    for (const u of [0.5 - 0.5 / Math.sqrt(3), 0.5 + 0.5 / Math.sqrt(3)]) {
      const b = second(u);
      for (let i = 0; i < 4; i++)
        for (let j = 0; j < 4; j++) {
          const a = seg - 3 + i,
            c = seg - 3 + j;
          if (a >= 0 && a < N && c >= 0 && c < N) curvature[a][c] += 0.5 * b[i] * b[j];
        }
    }
  const A: Float64Array[] = [];
  for (const [index, { pp0: p }] of obs.entries()) {
    if (index % 16 === 0) await setImmediate(undefined, { signal });
    const at = k.widths.map((_, j) => curveAt(k, j, p)),
      density = new Float64Array(w.length + 1);
    let j = 0;
    w.forEach((width, i) => {
      if (width < k.widths[0]) return;
      while (j + 1 < at.length && width >= k.widths[j + 1]) j++;
      let v = at[j];
      if (j === at.length - 1) v *= k.widths[j] / width;
      else {
        const t = (width - k.widths[j]) / (k.widths[j + 1] - k.widths[j]);
        const low = k.transitions[j],
          high = k.transitions[j + 1];
        if (k.discontinuities[j] && k.discontinuities[j + 1] && p >= low && p < high) {
          const u = (p - low) / (high - low),
            a = curveAt(k, j + 1, low),
            b = curveAt(k, j, high);
          v = k.beforeJump[j] + (k.beforeJump[j + 1] - a) * u + (a - k.beforeJump[j]) * t;
          if (v > k.beforeJump[j] + (k.beforeJump[j + 1] - k.beforeJump[j]) * u)
            v = k.afterJump[j] + (b - k.afterJump[j]) * u + (k.afterJump[j + 1] - b) * t;
        } else v += (at[j + 1] - at[j]) * t;
      }
      density[i + 1] = v * stpVolumePerMmol;
    });
    const row = new Float64Array(N);
    for (let i = 0; i < segments * sub; i++) {
      const seg = Math.floor(i / sub),
        u = (i % sub) / sub,
        l = basis(u - 1 / sub),
        r = basis(u);
      for (let off = 0; off < 4; off++) {
        const col = seg - 3 + off;
        if (col >= 0 && col < N)
          row[col] += ((density[i] * l[off] + density[i + 1] * r[off]) * h) / (2 * sub);
      }
    }
    A.push(row);
  }
  const gram = matrix(),
    rhs = new Float64Array(N);
  for (const [i, row] of A.entries())
    for (let j = 0; j < N; j++) {
      rhs[j] += row[j] * obs[i].uptake;
      for (let l = 0; l < N; l++) gram[j][l] += row[j] * row[l];
    }
  async function evaluate(weight: number) {
    await setImmediate(undefined, { signal });
    const system = gram.map((r, j) => r.map((v, i) => v + weight * curvature[j][i]));
    const sol = nnls(system, rhs, (ix, z) => {
      const values = new Float64Array(N);
      ix.forEach((col, j) => {
        values[col] = z[j];
      });
      const errors = A.map((row, i) => obs[i].uptake - dot(row, values));
      return Float64Array.from(
        ix,
        (col) =>
          A.reduce((s, row, i) => s + row[col] * errors[i], 0) -
          weight * dot(curvature[col], values),
      );
    });
    const fitted = A.map((r) => dot(r, sol.x));
    let roughness = 0;
    for (let i = 0; i < segments; i++)
      roughness +=
        (((sol.x[i] ?? 0) -
          3 * (sol.x[i - 1] ?? 0) +
          3 * (sol.x[i - 2] ?? 0) -
          (sol.x[i - 3] ?? 0)) /
          3) **
        2;
    return {
      ...sol,
      lambda: weight,
      fitted,
      rmse: Math.sqrt(fitted.reduce((s, v, i) => s + (v - obs[i].uptake) ** 2, 0) / obs.length),
      roughness,
    };
  }
  const candidates = [];
  const weights =
    lambda === undefined ? Array.from({ length: 13 }, (_, i) => 10 ** (3 - i / 2)) : [lambda];
  if (lambda === undefined && !weights.includes(scanLambda)) weights.push(scanLambda);
  for (const weight of weights.sort((a, b) => b - a)) candidates.push(await evaluate(weight));
  // G12 solves from high to low, but stores by the original (ascending) index.
  // Both the adjacent-knot filter and the smoothing spline consume that order.
  candidates.reverse();
  const good = candidates.filter((c) => c.converged);
  if (!good.length) throw new Error('样条反演未收敛。');
  const scan = lambda === undefined ? regularizationScan(good) : undefined;
  const selected = scan ? await evaluate(10 ** scan.logLambda) : good[0];
  if (!selected.converged) throw new Error('最终正则化参数下样条反演未收敛。');
  const profile = (seg: number, u: number) =>
    basis(u).reduce((s, v, i) => s + v * (selected.x[seg - 3 + i] ?? 0), 0);
  const integral = (seg: number, u: number) =>
    (h * u * (profile(seg, 0) + 4 * profile(seg, u / 2) + profile(seg, u))) / 6;
  const prefix = [0];
  for (let i = 0; i < segments; i++) prefix.push(prefix[i] + integral(i, 1));
  let total = 0,
    area = 0,
    areaBaseline = 0,
    displayArea = 0,
    previousWidth = 0;
  const remainingEdges = new Set([20, 500]);
  // Mixed-geometry files encode switches in the final row, not in their name.
  // G12 starts in slit geometry, switching only at a recorded transition.
  const codes = k.geometryCodes;
  let areaFactor = k.geometry === 'Cylinder' ? 40000 : 20000;
  const areaFactors = k.widths.map((_, j) => {
    if (codes && j > 0) {
      if (codes[j - 1] === 20000 && codes[j] === 40000) areaFactor = 40000;
      if ((codes[j - 1] === 20000 || codes[j - 1] === 40000) && codes[j] === 60000)
        areaFactor = 60000;
    }
    return areaFactor * k.areaMultiplier;
  });
  const distribution = k.widths.slice(first, last + 1).map((original, i) => {
    let width = original;
    // The first reported bin can itself cross 20 Å when low pressure data is absent.
    for (const edge of remainingEdges) {
      if (Math.abs(original - edge) < 0.005) remainingEdges.delete(edge);
      else if (width > edge) {
        width = edge;
        remainingEdges.delete(edge);
      }
    }
    const coordinate = Math.max(0, Math.min(segments, (Math.log(width) - start) / h));
    // The last half interval rounds to the zero-padded spline, not the last cubic.
    const seg = Math.round(coordinate);
    const u = coordinate - seg;
    let cumulative = Math.max(0, prefix[seg] + integral(seg, u));
    if (profile(seg, u) < 0) cumulative = total;
    total = cumulative;
    const geometryFactor = areaFactors[first + i];
    let increment = 0;
    {
      const nodes = [0.1488743389, 0.4333953941, 0.6794095682, 0.8650633666, 0.9739065285],
        weights = [0.2955242247, 0.2692667193, 0.2190863625, 0.1494513491, 0.0666713443];
      const step = (width - previousWidth) / 3;
      for (let sub = 0; sub < 3; sub++) {
        const mid = previousWidth + (sub + 0.5) * step;
        for (let j = 0; j < nodes.length; j++)
          for (const sign of [-1, 1]) {
            const w = mid + (sign * nodes[j] * step) / 2;
            const pos = (Math.log(w) - start) / h;
            if (pos <= 0 || pos >= segments) continue;
            const ix = Math.round(pos);
            increment +=
              ((step / 2) * weights[j] * geometryFactor * profile(ix, pos - ix)) / (w * w);
          }
      }
    }
    previousWidth = width;
    area += increment;
    // The native baseline is the bin before the first transition. When the
    // first transition is already at index zero, its predecessor is padding.
    if (!i && firstTransition > 0) areaBaseline = Math.max(0, area);
    const previousArea = displayArea;
    displayArea = Math.max(0, area - areaBaseline);
    return {
      widthAngstrom: width,
      poreVolumeCm3G: 0,
      cumulativeCm3G: total,
      cumulativeAreaM2G: displayArea,
      areaM2G: displayArea - previousArea,
      dvDWidthAngstrom: Math.max(0, profile(seg, u)) / width,
      dAreaDWidthAngstrom: (geometryFactor * Math.max(0, profile(seg, u))) / (width * width),
    };
  });
  // G12 outputs the spline cumulative and differential, not bin increments.
  // Small local decreases must not be integrated twice into the extra bins.
  let allocated = 0;
  for (const bin of distribution) {
    const upper = Math.max(allocated, Math.min(total, bin.cumulativeCm3G));
    bin.poreVolumeCm3G = upper - allocated;
    allocated = upper;
  }
  // OPT bins are integrated intervals, unlike the discrete measured-mode bins.
  // Interior edges use the same spline. Only the band aggregates enforce
  // monotonicity; the instrument table retains its original spline values.
  function cumulativeAt(width: number) {
    const i = distribution.findIndex((p) => p.widthAngstrom >= width);
    if (i < 0) return total;
    const p = distribution[i];
    if (p.widthAngstrom === width) return p.cumulativeCm3G;
    const previous = distribution[i - 1]?.cumulativeCm3G ?? 0;
    const coord = Math.max(0, Math.min(segments, (Math.log(width) - start) / h));
    const seg = Math.round(coord);
    return Math.max(previous, Math.min(p.cumulativeCm3G, prefix[seg] + integral(seg, coord - seg)));
  }
  let lowerVolume = 0;
  const poreBands = [...edges, Infinity].map((upper, i) => {
    const cumulativeCm3G = Math.max(lowerVolume, Math.min(total, cumulativeAt(upper * 10))),
      volumeCm3G = cumulativeCm3G - lowerVolume;
    lowerVolume = cumulativeCm3G;
    return {
      minWidthNm: edges[i - 1] ?? 0,
      maxWidthNm: Number.isFinite(upper) ? upper : null,
      volumeCm3G,
      cumulativeCm3G,
      fraction: total > 0 ? volumeCm3G / total : null,
    };
  });
  return {
    poreBands,
    // Keep native integrations for parity, separately bound the bins supported by measured transitions.
    supportAngstrom: [k.widths[firstTransition], k.widths[last]],
    supportBaseline:
      firstTransition === 0
        ? 0
        : Math.min(total, Math.max(0, cumulativeAt(k.widths[firstTransition]))),
    volumeThrough20Angstrom: Math.min(total, Math.max(0, cumulativeAt(20))),
    gridStart,
    gridMinWidthAngstrom: minWidth,
    method: 'sicope-logwidth-spline-nnls-v3',
    pointSelection: 'opt',
    sourcePointCount: source.length,
    omittedPoints: 0,
    lambda: selected.lambda,
    selection: lambda === undefined ? 'opt-combined' : 'fixed',
    logLambda: Math.log10(selected.lambda),
    scan,
    converged: Boolean(selected.converged),
    candidates: candidates.map(({ lambda, rmse, roughness, iterations, converged }) => ({
      lambda,
      rmse,
      roughness,
      iterations,
      converged,
    })),
    rmse: selected.rmse,
    distribution,
    totalAreaM2G: displayArea,
    totalPoreVolumeCm3G: total,
    fit: obs.map((p, i) => ({
      ...p,
      fitted: selected.fitted[i],
      residual: p.uptake - selected.fitted[i],
    })),
  };
}
