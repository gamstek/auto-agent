import { stpVolumePerMmol, type Point } from '../isotherm';
import { inReportRange } from './report-range';
import type { CalculationOptions } from '../contracts';

type Row = Point & { x: number; y: number };
function regress(rows: Row[], robust = false) {
  if (new Set(rows.map((p) => p.x)).size < 2)
    throw new Error('线性回归至少需要两个不同的有效横坐标。');
  const n = rows.length,
    mx = rows.reduce((s, p) => s + p.x, 0) / n,
    my = rows.reduce((s, p) => s + p.y, 0) / n;
  let weights: number[] = rows.map(() => 1);
  for (let iteration = 1; ; iteration++) {
    const sum = weights.reduce((a, b) => a + b, 0);
    const wx = rows.reduce((a, p, i) => a + weights[i] * p.x, 0) / sum;
    const wy = rows.reduce((a, p, i) => a + weights[i] * p.y, 0) / sum;
    let denom = 0,
      num = 0,
      xx = 0,
      xy = 0,
      yy = 0;
    for (const [i, { x, y }] of rows.entries()) {
      const w = weights[i];
      denom += w * (x - wx) ** 2;
      num += w * (x - wx) * (y - wy);
      // The software computes uncertainty and correlation around unweighted means.
      xx += (w * x - mx) ** 2;
      yy += (w * y - my) ** 2;
      xy += (w * x - mx) * (w * y - my);
    }
    const slope = num / denom,
      intercept = wy - slope * wx;
    const correlation = n === 2 ? 1 : xy / Math.sqrt(xx * yy);
    const residuals = rows.map((p) => p.y - (intercept + slope * p.x));
    const sigma =
      n === 2
        ? 0
        : Math.sqrt(
            (residuals.reduce((a, r, i) => a + weights[i] * r * r, 0) * n) / ((n - 2) * sum),
          );
    const slopeError = sigma / Math.sqrt(xx),
      interceptError = sigma * Math.sqrt(1 / sum + mx ** 2 / xx);
    if (![slope, intercept, correlation, slopeError, interceptError].every(Number.isFinite))
      throw new Error('回归点集或权重退化，无法计算拟合参数。');
    const converged = !robust || n === 2 || (0.2 * slope >= slopeError && correlation >= 0.8);
    if (converged || iteration === 11) {
      return {
        slope,
        intercept,
        slopeError,
        interceptError,
        correlation,
        rSquared: correlation ** 2,
        iterations: iteration,
        converged,
        fitPointCount: n,
        fitRows: rows.map((p, i) => ({
          ...p,
          weight: weights[i],
          fitted: slope * p.x + intercept,
        })),
      };
    }
    // Compatibility: signed median and weights in sorted residual order (not MAD).
    residuals.sort((a, b) => b - a);
    const median = (residuals[Math.floor(n / 2)] + residuals[Math.floor((n - 1) / 2)]) / 2;
    if (median === 0) throw new Error('t-Plot 残差中位数为零，不能继续迭代。');
    weights = residuals.map((r) => {
      const u = r / ((4.685 * median) / 0.6745);
      return Math.abs(u) < 1 ? (1 - u * u) ** 2 : 0;
    });
  }
}

export function fitLangmuir(
  points: Point[],
  options: NonNullable<CalculationOptions['langmuir']>,
  crossSectionNm2: number,
) {
  const { minPP0 = 0, maxPP0 = 1.1, saturationMmHg } = options;
  const relative = options.minPP0 !== undefined || options.maxPP0 !== undefined;
  const absolute = options.minPressureMmHg !== undefined || options.maxPressureMmHg !== undefined;
  if (options.useReportPoints && (relative || absolute))
    throw new Error('原选点与指定压力区间不能同时使用。');
  if (relative && absolute) throw new Error('Langmuir 只能指定一种压力区间。');
  const { minPressureMmHg = 0.001, maxPressureMmHg = 760 } = options;
  if (!(minPressureMmHg < maxPressureMmHg && minPP0 < maxPP0 && crossSectionNm2 > 0))
    throw new Error('请核对 Langmuir 压力范围与分子横截面积。');
  const fit = regress(
    points
      .filter((p) => !relative || inReportRange(p.pp0, minPP0, maxPP0))
      .map((p) => {
        const x = p.pressureMmHg ?? (saturationMmHg === undefined ? NaN : p.pp0 * saturationMmHg);
        if (!Number.isFinite(x) || x < 0)
          throw new Error('Langmuir 需要绝对压力（mmHg）或已确认的饱和压力。');
        return { ...p, x };
      })
      .filter(
        (p) =>
          relative ||
          options.useReportPoints ||
          inReportRange(p.x, minPressureMmHg, maxPressureMmHg),
      )
      .map((p) => {
        if (!p.uptake || !p.x) throw new Error('Langmuir 选点的压力和吸附量不能为零。');
        return { ...p, y: p.x / p.uptake };
      }),
  );
  if (fit.slope <= 0 || fit.intercept <= 0)
    throw new Error('Langmuir 斜率或截距非正，不能报告物理有效的单层容量。');
  const qm = 1 / fit.slope;
  const areaM2G = (qm * 602.214076 * crossSectionNm2) / stpVolumePerMmol;
  return {
    ...fit,
    qm,
    bPerMmHg: fit.slope / fit.intercept,
    areaM2G,
    areaErrorM2G: (areaM2G * fit.slopeError) / fit.slope,
    minPP0: Math.min(...fit.fitRows.map((p) => p.pp0)),
    maxPP0: Math.max(...fit.fitRows.map((p) => p.pp0)),
    windowUnit: relative ? 'P/P0' : 'mmHg',
    selectedWindow: relative
      ? [minPP0, maxPP0]
      : options.useReportPoints
        ? [Math.min(...fit.fitRows.map((p) => p.x)), Math.max(...fit.fitRows.map((p) => p.x))]
        : [minPressureMmHg, maxPressureMmHg],
    warnings: ['Langmuir 面积以均一表面单层吸附为前提，不可替代 BET 面积。'],
  };
}

export type Film = NonNullable<CalculationOptions['tplot']>['thickness'];
export function filmAngstrom(p: number, film: Film) {
  if (!(p > 0 && p < 1)) throw new Error('膜厚计算要求 0 < P/P0 < 1。');
  if (film === 'type-1') return (60.65 / (0.03071 - Math.log10(p))) ** 0.3968;
  if (film === 'harkins-jura') return Math.sqrt(13.99 / (0.034 - Math.log10(p)));
  if (film === 'halsey') return 3.54 * (-5 / Math.log(p)) ** 0.333;
  if (film === 'carbon-black-stsa') return 2.98 + 6.45 * p + 0.88 * p * p;
  const target = Math.log10(p);
  let lo = 0,
    hi = 1;
  const pressure = (t: number) => -16.11 / (t * t) + 0.1682 * Math.exp(-0.1137 * t);
  while (pressure(hi) < target) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (pressure(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}
export function fitTPlot(
  points: Point[],
  options: NonNullable<CalculationOptions['tplot']>,
  density: number,
  totalArea?: number | null,
) {
  const {
    thickness,
    minThicknessA = 0,
    maxThicknessA = 100,
    minPP0 = 0.01,
    maxPP0 = 0.999,
  } = options;
  if (
    options.useReportPoints &&
    [options.minThicknessA, options.maxThicknessA, options.minPP0, options.maxPP0].some(
      (v) => v !== undefined,
    )
  )
    throw new Error('原选点与指定压力或膜厚区间不能同时使用。');
  if (!(minThicknessA < maxThicknessA && minPP0 < maxPP0 && density > 0))
    throw new Error('请核对 t-Plot 膜厚范围与液体体积换算系数。');
  const coord = (p: Point) =>
    thickness === 'broekhoff-de-boer' && p.pp0 >= 0.990929 ? 0 : filmAngstrom(p.pp0, thickness);
  const fit = regress(
    points
      .filter(
        (p) =>
          p.pp0 > 0 &&
          p.pp0 < 1 &&
          p.uptake !== 0 &&
          (options.useReportPoints || inReportRange(p.pp0, minPP0, maxPP0)),
      )
      .map((p) => ({ ...p, x: coord(p), y: p.uptake }))
      .filter((p) => options.useReportPoints || inReportRange(p.x, minThicknessA, maxThicknessA)),
    true,
  );
  const areaCorrection =
    options.areaCorrection !== undefined &&
    options.areaCorrection >= 0.1 &&
    options.areaCorrection <= 1
      ? options.areaCorrection
      : 1;
  const externalAreaM2G = (fit.slope * density * 10000) / areaCorrection;
  const warnings: string[] = [];
  if (!fit.converged) warnings.push('t-Plot 达到迭代上限，保留末轮数值供核对。');
  if (fit.intercept < 0 || fit.slope < 0) warnings.push('回归给出负值，仅保留计算值供核对。');
  if (totalArea == null) warnings.push('缺少所选总面积，不能计算微孔面积。');
  else if (totalArea < externalAreaM2G) warnings.push('总面积小于外表面积，面积差为负。');
  return {
    ...fit,
    thickness,
    areaCorrection,
    totalArea,
    minPP0,
    maxPP0,
    minThicknessA: Math.min(...fit.fitRows.map((p) => p.x)),
    maxThicknessA: Math.max(...fit.fitRows.map((p) => p.x)),
    selectedWindow: options.useReportPoints
      ? [Math.min(...fit.fitRows.map((p) => p.x)), Math.max(...fit.fitRows.map((p) => p.x))]
      : [minThicknessA, maxThicknessA],
    externalAreaM2G,
    microporeVolumeCm3G: fit.intercept * density,
    microporeAreaM2G: totalArea == null ? null : totalArea - externalAreaM2G,
    warnings,
  };
}
