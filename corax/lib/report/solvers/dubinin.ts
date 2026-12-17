import { setImmediate } from 'node:timers/promises';
import type { CalculationOptions } from '../contracts';
import type { Point } from '../isotherm';
import { inReportRange } from './report-range';
import { regress } from './linear-models';

// Minimize residual variance over the instrument grid. Centering removes the intercept.
async function optimize(logP: number[], logQ: number[], signal?: AbortSignal) {
  const count = logP.length,
    mean = logQ.reduce((s, v) => s + v, 0) / count;
  const y = logQ.map((q) => q - mean),
    x = new Float64Array(count);
  let best: number | undefined,
    minimum = Infinity;
  for (let step = 10000; step <= 100000; step++) {
    if (step % 1024 === 0) {
      await setImmediate();
      signal?.throwIfAborted();
    }
    const n = step / 10000;
    let sum = 0,
      xx = 0,
      xy = 0,
      error = 0;
    for (let i = 0; i < count; i++) sum += x[i] = logP[i] ** n;
    for (let i = 0; i < count; i++) {
      x[i] -= sum / count;
      xx += x[i] * x[i];
      xy += x[i] * y[i];
    }
    if (!xx) continue;
    const slope = xy / xx;
    for (let i = 0; i < count; i++) error += (y[i] - slope * x[i]) ** 2;
    if (error < minimum) {
      minimum = error;
      best = n;
    }
  }
  return best;
}

export async function fitDubinin(
  model: 'DR' | 'DA',
  points: Point[],
  options: NonNullable<CalculationOptions['da']>,
  gas: string,
  temperature: number,
  density: number,
  crossSection: number,
  signal?: AbortSignal,
) {
  const { minPP0 = 0.0001, maxPP0 = 0.05 } = options;
  const affinity = gas === 'N2' ? 0.33 : gas === 'AR' ? 0.267 : gas === 'CO2' ? 0.461 : undefined;
  if (!affinity) throw new Error('60046：该气体缺少有效的微孔亲和系数。');
  const beta = options.beta ?? affinity;
  if (minPP0 >= maxPP0 || maxPP0 >= 1) throw new Error('请核对微孔拟合相对压力区间。');
  const rows = points.filter(
    (p) => inReportRange(p.pp0, minPP0, maxPP0) && p.pp0 > 0 && p.pp0 < 1 && p.uptake > 0,
  );
  const count = model === 'DA' ? 3 : 2;
  if (new Set(rows.map((p) => p.pp0)).size < count)
    throw new Error(`${model} 至少需要 ${count} 个不同压力的正吸附量点。`);
  const logP = rows.map((p) => -Math.log10(p.pp0)),
    logQ = rows.map((p) => Math.log10(p.uptake));
  const automatic = model === 'DA' && options.exponent === undefined;
  const optimum = automatic ? await optimize(logP, logQ, signal) : undefined;
  const fallback = automatic && (optimum === undefined || optimum <= 1 || optimum > 4);
  const exponent = fallback ? (options.fallbackExponent ?? 2) : (options.exponent ?? optimum ?? 2);
  const fit = regress(rows.map((p, i) => ({ ...p, x: logP[i] ** exponent, y: logQ[i] })));
  if (fit.slope >= 0) throw new Error(`${model} 拟合斜率非负，无法计算特征能。`);
  const capacityCm3StpG = 10 ** fit.intercept,
    microporeVolumeCm3G = capacityCm3StpG * density;
  const energyKJMol =
    (2.303 * 0.00831446261815324 * temperature) / (beta * (-2.303 * fit.slope) ** (1 / exponent));
  const volumeErrorCm3G = microporeVolumeCm3G * (10 ** fit.interceptError - 1);
  // Polynomial approximation to Gamma(1+1/(3n)) used for DA equivalent area.
  const gamma = [
    0.035868343, -0.193527818, 0.482199394, -0.756704078, 0.918206857, -0.897056937, 0.988205891,
    -0.577191652, 1,
  ].reduce((s, c) => s / (3 * exponent) + c);
  const equivalentAreaM2G =
    model === 'DR'
      ? (capacityCm3StpG * crossSection * 6.02214076e5) / 22414
      : 2000 * microporeVolumeCm3G * (energyKJMol / 8.969) ** 0.333333333 * gamma;
  if (
    ![microporeVolumeCm3G, energyKJMol, equivalentAreaM2G, volumeErrorCm3G].every(
      Number.isFinite,
    ) ||
    equivalentAreaM2G <= 0
  )
    throw new Error('微孔拟合结果超出有效范围。');
  const result = {
    ...fit,
    correlation: Math.abs(fit.correlation),
    pressureRange: [minPP0, maxPP0],
    beta,
    exponent,
    automatic,
    optimum,
    fallback,
    capacityCm3StpG,
    microporeVolumeCm3G,
    volumeErrorCm3G,
    energyKJMol,
    equivalentAreaM2G,
    warnings: fallback ? [`60044：自动指数 ${optimum ?? '无解'}，改用固定指数 ${exponent}。`] : [],
  };
  return model === 'DR' ? { model: 'DR' as const, ...result } : { model: 'DA' as const, ...result };
}
