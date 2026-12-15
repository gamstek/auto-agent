// Small dense solve for the regularization scan (at most 14 knots).
function solve(matrix: number[][], rhs: number[]) {
  const a = matrix.map((row, i) => [...row, rhs[i]]);
  const n = a.length;
  for (let j = 0; j < n; j++) {
    let pivot = j;
    for (let i = j + 1; i < n; i++) if (Math.abs(a[i][j]) > Math.abs(a[pivot][j])) pivot = i;
    [a[j], a[pivot]] = [a[pivot], a[j]];
    if (!a[j][j]) throw new Error('正则化曲线方程奇异。');
    for (let i = j + 1; i < n; i++) {
      const f = a[i][j] / a[j][j];
      for (let k = j; k <= n; k++) a[i][k] -= f * a[j][k];
    }
  }
  const result = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    let v = a[i][n];
    for (let j = i + 1; j < n; j++) v -= a[i][j] * result[j];
    result[i] = v / a[i][i];
  }
  return result;
}

const dot = (x: number[], y: number[]) => x.reduce((s, v, i) => s + v * y[i], 0);

// G12 smoothing spline on log(RMS) and log(roughness). Solve the Reinsch
// equations for the residual budget, not a generic three-point corner test.
function planeCorner(x: number[], y: number[]) {
  const n = x.length;
  const h = x.slice(1).map((v, i) => v - x[i]);
  const q = h.slice(1).map((right, i) => {
    const left = h[i];
    const row = new Array<number>(n).fill(0);
    row[i] = 1 / left;
    row[i + 1] = -1 / left - 1 / right;
    row[i + 2] = 1 / right;
    return row;
  });
  const target = n * 0.015 ** 2;
  let penalty = 0,
    previous = -target;
  const rhs = q.map((row) => dot(row, y));
  for (let iteration = 0; iteration < 64; iteration++) {
    const system = q.map((row, i) =>
      q.map(
        (other, j) =>
          penalty * dot(row, other) +
          (i === j
            ? (2 * (h[i] + h[i + 1])) / 3
            : Math.abs(i - j) === 1
              ? h[Math.max(i, j)] / 3
              : 0),
      ),
    );
    const inner = solve(system, rhs);
    const change = x.map((_, i) => q.reduce((s, row, j) => s + row[i] * inner[j], 0));
    const norm = dot(change, change);
    const error = penalty ** 2 * norm;
    if (error >= target || error <= previous || norm === 0 || iteration === 63) {
      const fitted = y.map((v, i) => v - penalty * change[i]);
      const second = [0, ...inner, 0];
      const cubic = h.map((width, i) => (second[i + 1] - second[i]) / (3 * width));
      const slope = h.map(
        (width, i) => (fitted[i + 1] - fitted[i]) / width - width * (second[i] + width * cubic[i]),
      );
      // The instrument evaluates the same coefficients on both coordinate axes.
      function derivatives(axis: number[], i: number) {
        const j = axis[i] <= axis[0] ? 0 : axis[i] > axis[n - 1] ? n - 2 : i - 1;
        const delta = axis[i] - axis[j];
        return [
          slope[j] + 2 * second[j] * delta + 3 * cubic[j] * delta ** 2,
          2 * second[j] + 6 * cubic[j] * delta,
        ];
      }
      const curvature = x.map((_, i) => {
        const [dx, dxx] = derivatives(y, i),
          [dy, dyy] = derivatives(x, i);
        return Math.abs(dx * dyy - dy * dxx) / Math.hypot(dx, dy) ** 3;
      });
      return curvature.reduce(
        (best, v, i) => (Number.isFinite(v) && (best < 0 || v > curvature[best]) ? i : best),
        -1,
      );
    }
    const v = q.map((row) => dot(row, change));
    const grad = norm - penalty * dot(v, solve(system, v));
    if (!Number.isFinite(grad) || grad === 0) return -1;
    penalty += (target - error) / ((Math.sqrt(target / norm) + penalty) * grad);
    previous = error;
  }
  return -1;
}

type Candidate = { lambda: number; rmse: number; roughness: number };
export function regularizationScan(candidates: Candidate[]) {
  const seen = new Set<number>();
  const knots = candidates.filter(({ rmse, roughness }, i) => {
    const next = candidates[i + 1];
    if (
      !(rmse > 0 && roughness > 0) ||
      seen.has(Math.log(rmse)) ||
      (next && (Math.abs(next.rmse - rmse) < 1e-15 || Math.abs(next.roughness - roughness) < 1e-15))
    )
      return false;
    seen.add(Math.log(rmse));
    return true;
  });
  if (knots.length < 3) throw new Error('正则化扫描缺少不同的有效候选，请指定正 λ。');
  const x = knots.map((c) => c.roughness),
    y = knots.map((c) => c.rmse * c.roughness);
  const mx = x.reduce((a, b) => a + b) / x.length,
    my = y.reduce((a, b) => a + b) / y.length;
  const centered = x.map((v) => v - mx);
  const b =
      dot(
        centered,
        y.map((v) => v - my),
      ) / dot(centered, centered),
    a = my - b * mx;
  const ls = knots.map((c) => {
    const d = c.rmse - b;
    return (2 * a) / (d ** 3 * (1 + (a * a) / d ** 4) ** 1.5);
  });
  const index = ls.reduce(
    (best, v, i) => (Number.isFinite(v) && (best < 0 || v > ls[best]) ? i : best),
    -1,
  );
  if (index < 0) throw new Error('正则化曲率无效，请指定正 λ。');
  const l1 = Math.log10(knots[index].lambda);
  const corner = planeCorner(
    knots.map((c) => Math.log(c.rmse)),
    x.map((v) => Math.log(v)),
  );
  const l2 = corner < 0 ? null : Math.log10(knots[corner].lambda);
  const logLambda = l2 === null || l2 <= 0 ? l1 : l1 >= 0 ? (l1 + l2) / 2 : 1;
  return { logLambda, leastSquaresLogLambda: l1, curveLogLambda: l2 };
}
