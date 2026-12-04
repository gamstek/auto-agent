import { stpVolumePerMmol, type Point } from '../isotherm';

type Row = Point & { x: number; y: number };
function regress(rows: Row[]) {
  if (new Set(rows.map((p) => p.x)).size < 2)
    throw new Error('线性回归至少需要两个不同的有效横坐标。');
  const n = rows.length,
    mx = rows.reduce((s, p) => s + p.x, 0) / n,
    my = rows.reduce((s, p) => s + p.y, 0) / n;
  let xx = 0,
    xy = 0,
    yy = 0;
  for (const { x, y } of rows) {
    xx += (x - mx) ** 2;
    xy += (x - mx) * (y - my);
    yy += (y - my) ** 2;
  }
  const slope = xy / xx,
    intercept = my - slope * mx,
    rSquared = xy ** 2 / (xx * yy);
  if (!(slope > 0) || ![slope, intercept, rSquared].every(Number.isFinite))
    throw new Error('未得到有效的正斜率线性拟合。');
  return {
    slope,
    intercept,
    rSquared,
    fitPointCount: n,
    fitRows: rows.map((p) => ({ ...p, fitted: slope * p.x + intercept })),
  };
}

export function fitLangmuir(
  points: (Point & { pressureMmHg?: number })[],
  options: { minPP0?: number; maxPP0?: number; saturationMmHg?: number },
  crossSectionNm2: number,
) {
  const { minPP0 = 0.05, maxPP0 = 0.3, saturationMmHg } = options;
  if (!(minPP0 < maxPP0 && crossSectionNm2 > 0))
    throw new Error('请核对 Langmuir 压力范围与分子横截面积。');
  const fit = regress(
    points
      .filter((p) => p.pp0 >= minPP0 && p.pp0 <= maxPP0 && p.uptake > 0)
      .map((p) => {
        const x = p.pressureMmHg ?? (saturationMmHg === undefined ? NaN : p.pp0 * saturationMmHg);
        if (!Number.isFinite(x) || x <= 0)
          throw new Error('Langmuir 需要绝对压力（mmHg）或已确认的饱和压力。');
        return { ...p, x, y: x / p.uptake };
      }),
  );
  if (fit.intercept <= 0) throw new Error('Langmuir 截距非正，不能报告物理有效的单层容量。');
  const qm = 1 / fit.slope;
  return {
    ...fit,
    qm,
    bPerMmHg: fit.slope / fit.intercept,
    areaM2G: (qm * 602.214076 * crossSectionNm2) / stpVolumePerMmol,
    minPP0,
    maxPP0,
    selectedWindow: [minPP0, maxPP0],
    warnings: ['Langmuir 面积以均一表面单层吸附为前提，不可替代 BET 面积。'],
  };
}

export type Film = 'harkins-jura' | 'halsey' | 'carbon-black-stsa' | 'broekhoff-de-boer';
export function filmAngstrom(p: number, film: Film) {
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
  options: {
    thickness: Film;
    minThicknessA?: number;
    maxThicknessA?: number;
    maxPP0?: number;
  },
  density: number,
  betArea?: number | null,
) {
  const { thickness, minThicknessA = 3.5, maxThicknessA = 5 } = options;
  if (!(minThicknessA < maxThicknessA && density > 0))
    throw new Error('请核对 t-Plot 膜厚范围与液体体积换算系数。');
  const coord = (p: Point) =>
    p.pp0 > 0 && p.pp0 < 1 && p.pp0 <= (options.maxPP0 ?? 1) ? filmAngstrom(p.pp0, thickness) : NaN;
  const fit = regress(
    points
      .map((p) => ({ ...p, x: coord(p), y: p.uptake }))
      .filter((p) => p.x >= minThicknessA && p.x <= maxThicknessA && p.y > 0),
  );
  const externalAreaM2G = fit.slope * density * 10000;
  const warnings: string[] = [];
  if (fit.intercept < 0) warnings.push('截距为负，不能据此报告微孔容。');
  if (!(betArea && betArea >= externalAreaM2G))
    warnings.push('缺少有效且不小于外表面积的同次 BET 面积，不能报告微孔面积。');
  return {
    ...fit,
    thickness,
    minThicknessA,
    maxThicknessA,
    selectedWindow: [minThicknessA, maxThicknessA],
    externalAreaM2G,
    microporeVolumeCm3G: fit.intercept >= 0 ? fit.intercept * density : null,
    microporeAreaM2G: betArea && betArea >= externalAreaM2G ? betArea - externalAreaM2G : null,
    warnings,
  };
}
