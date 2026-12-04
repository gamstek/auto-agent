import type { Point } from './isotherm';
import { fitBet } from './solvers/bet';

/** Describe the printed window. Evaluating it against a standard belongs to the analyst. */
export function betEvidence(
  points: Point[],
  adsorption: Point[],
  pages: number[],
  referenceComplete = true,
) {
  const base = { pages, count: points.length, points };
  if (points.length < 2 || points.some((p) => !(p.pp0 > 0 && p.pp0 < 1 && p.uptake > 0)))
    return { ...base, consecutive: null, diagnostic: '缺少可回归的有效 BET 点。' };
  const matches = (a: Point | undefined, b: Point) =>
    !!a &&
    Math.abs(a.pp0 - b.pp0) <= 1e-9 &&
    Math.abs(a.uptake - b.uptake) <= Math.max(0.00011, Math.abs(b.uptake) * 1e-6);
  const referenceAvailable = referenceComplete && adsorption.length > 0;
  const consecutive = referenceAvailable
    ? adsorption.some((_, start) => points.every((p, i) => matches(adsorption[start + i], p)))
    : null;
  const continuity = {
    consecutive,
    referencePointCount: adsorption.length,
    ...(!referenceAvailable && {
      continuityNote: '吸附支参照缺失或提取不完整，无法核对原表选点是否连续。',
    }),
  };
  const range = points.map((p) => p.pp0);
  const decreases = points.flatMap((p, i) => {
    if (!i) return [];
    const prev = points[i - 1],
      before = prev.uptake * (1 - prev.pp0),
      after = p.uptake * (1 - p.pp0);
    return after <= before
      ? [{ from: prev.pp0, to: p.pp0, before, after, delta: after - before }]
      : [];
  });
  try {
    const f = fitBet(points, Math.min(...range), Math.max(...range));
    const crossings = new Set<number>();
    const qm = f.qm;
    if (qm !== null)
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        if (p.uptake === qm) crossings.add(p.pp0);
        if (!i) continue;
        const a = points[i - 1];
        if ((qm - a.uptake) * (qm - p.uptake) < 0)
          crossings.add(a.pp0 + ((p.pp0 - a.pp0) * (qm - a.uptake)) / (p.uptake - a.uptake));
      }
    const measuredMonolayerPP0 = crossings.size === 1 ? [...crossings][0] : null;
    return {
      ...base,
      ...continuity,
      decreases,
      slope: f.slope,
      intercept: f.intercept,
      c: f.c,
      qm,
      rSquared: f.rSquared,
      theoreticalMonolayerPP0: f.monolayerPP0,
      measuredMonolayerPP0,
      pressureDifferencePercent:
        measuredMonolayerPP0 && f.monolayerPP0
          ? (100 * Math.abs(f.monolayerPP0 - measuredMonolayerPP0)) / measuredMonolayerPP0
          : null,
    };
  } catch (e) {
    return { ...base, ...continuity, decreases, diagnostic: (e as Error).message };
  }
}
