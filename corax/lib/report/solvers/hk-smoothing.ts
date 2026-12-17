import type { Point } from '../isotherm';

// Natural cubic spline, evaluated at sorted abscissae on the same interval.
function interpolate(x: number[], y: number[], at: number[]) {
  const last = x.length - 1;
  const h = x.slice(1).map((v, i) => v - x[i]);
  if (h.some((v) => v <= 0)) throw new Error('HK 平滑要求吸附量严格递增。');
  const second = new Float64Array(x.length),
    upper = new Float64Array(x.length);
  for (let i = 1; i < last; i++) {
    const a = h[i - 1],
      b = h[i];
    const pivot = 2 * (a + b) - a * upper[i - 1];
    upper[i] = b / pivot;
    second[i] = (6 * ((y[i + 1] - y[i]) / b - (y[i] - y[i - 1]) / a) - a * second[i - 1]) / pivot;
  }
  for (let i = last - 1; i > 0; i--) second[i] -= upper[i] * second[i + 1];
  let j = 0;
  return at.map((v) => {
    while (j < last - 1 && x[j + 1] < v) j++;
    const b = (v - x[j]) / h[j],
      a = 1 - b;
    return (
      a * y[j] +
      b * y[j + 1] +
      (h[j] ** 2 * ((a ** 3 - a) * second[j] + (b ** 3 - b) * second[j + 1])) / 6
    );
  });
}

// Smooth P/P0 on an evenly spaced uptake grid, then return to measured Q.
export function smoothPressures(rows: Point[]) {
  const p = rows.map((r) => r.pp0);
  const offset = Math.max(0, 1e-7 - p[0]);
  const pressure = p.map((v) => v + offset).filter((v) => v < 0.2);
  const count = pressure.length;
  if (count < 5) return p;
  const q = rows.slice(0, count).map((r) => r.uptake);
  const density = count / (pressure[count - 1] - pressure[0]);
  const radius = density > 3000 ? 5 : density > 500 ? 4 : density > 200 ? 3 : density > 100 ? 2 : 1;
  const grid = q.map((_, i) => q[0] + ((q[count - 1] - q[0]) * i) / (count - 1));
  const values = interpolate(q, pressure, grid);
  const weights = Array.from({ length: 2 * radius + 1 }, (_, i) => {
    const angle = (Math.PI * i) / radius;
    return 0.42 - 0.5 * Math.cos(angle) + 0.08 * Math.cos(2 * angle);
  });
  const norm = weights.reduce((s, w) => s + w, 0);
  function sample(i: number) {
    if (i < 0) return values[0] + i * (values[1] - values[0]);
    if (i >= count)
      return values[count - 1] + (i - count + 1) * (values[count - 1] - values[count - 2]);
    return values[i];
  }
  const filtered = values.map(
    (_, i) => weights.reduce((s, w, j) => s + w * sample(i + j - radius), 0) / norm,
  );
  const result = interpolate(grid, filtered, q);
  if (result.some((v) => !(v > 0 && v < 1))) throw new Error('HK 平滑后相对压力超出有效范围。');
  return [...result, ...p.slice(count)];
}
