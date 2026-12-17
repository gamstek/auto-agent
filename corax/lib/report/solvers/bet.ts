import type { Point } from '../isotherm';
import { inReportRange } from './report-range';

// Printed isotherms normally lack the target column. Preserve the observed
// pressure even when a target is available; it is what enters the formula.
export function singlePointBet(
  points: Point[],
  crossSectionNm2: number,
  threshold: number | 'rouquerol' = 0.3,
) {
  const valid = points.filter((p) => p.pp0 > 0 && p.pp0 < 1 && p.uptake > 0);
  const q = (p: Point) => p.uptake * (1 - p.pp0);
  let chosen: Point | undefined;
  if (threshold === 'rouquerol') {
    valid.sort((a, b) => a.pp0 - b.pp0);
    chosen = valid.find(
      (p, i) =>
        i > 0 &&
        i + 1 < valid.length &&
        p.pp0 > valid[i - 1].pp0 &&
        p.pp0 < valid[i + 1].pp0 &&
        q(valid[i - 1]) < q(p) &&
        q(p) > q(valid[i + 1]),
    );
  } else
    for (const p of valid) {
      if (
        p.targetPP0 === threshold ||
        !chosen ||
        (chosen.targetPP0 !== threshold &&
          Math.abs(p.pp0 - threshold) < Math.abs(chosen.pp0 - threshold))
      )
        chosen = p;
    }
  if (!chosen) return null;
  const qm = (1 - chosen.pp0) * chosen.uptake;
  return {
    selection:
      threshold === 'rouquerol'
        ? 'rouquerol'
        : chosen.targetPP0 === threshold
          ? 'target'
          : 'nearest',
    targetPP0: threshold === 'rouquerol' ? chosen.pp0 : threshold,
    pp0: chosen.targetPP0 === threshold ? threshold : chosen.pp0,
    ...(threshold === 'rouquerol' && {
      globalMaximumPP0: valid.reduce((a, b) => (q(a) >= q(b) ? a : b)).pp0,
    }),
    measuredPP0: chosen.pp0,
    qm,
    areaM2G: (qm * 6.02214076e23 * crossSectionNm2) / 2.2414e22,
  };
}

export function fitBet(points: Point[], minPP0 = 0.045, maxPP0 = 0.31, crossSectionNm2 = 0.162) {
  const selected = points.filter(
    (p) => inReportRange(p.pp0, minPP0, maxPP0) && p.pp0 > 0 && p.pp0 < 1,
  );
  if (new Set(selected.map((p) => p.pp0)).size < 2)
    throw new Error('BET 拟合区间内至少需要两个不同压力点。');
  const xy = selected.map(({ pp0, uptake }) => [
    pp0,
    uptake === 0 ? 0 : pp0 / (uptake * (1 - pp0)),
  ]);
  const mx = xy.reduce((sum, [x]) => sum + x, 0) / xy.length;
  const my = xy.reduce((sum, [, y]) => sum + y, 0) / xy.length;
  const slope =
    xy.reduce((sum, [x, y]) => sum + (x - mx) * (y - my), 0) /
    xy.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  const intercept = my - slope * mx;
  const qm = 1 / (intercept + slope);
  const c = 1 / (intercept * qm);
  const ss = xy.reduce((sum, [, y]) => sum + (y - my) ** 2, 0);
  const residualSS = xy.reduce((sum, [x, y]) => sum + (y - intercept - slope * x) ** 2, 0);
  const xx = xy.reduce((sum, [x]) => sum + (x - mx) ** 2, 0);
  const rSquared = ss ? 1 - residualSS / ss : null;
  const sigma = xy.length === 2 ? 0 : Math.sqrt(residualSS / (xy.length - 2));
  const slopeError = sigma / Math.sqrt(xx),
    interceptError = sigma * Math.sqrt(1 / xy.length + mx ** 2 / xx);
  const warnings: string[] = [];
  if (selected.some((p) => p.uptake === 0)) warnings.push('零吸附量点按仪器规则使用 Y=0。');
  const positiveFinite = (value: number) => value > 0 && Number.isFinite(value);
  const finiteOrNull = (value: number) => (Number.isFinite(value) ? value : null);
  const area = qm * ((6.02214076e23 * crossSectionNm2) / 2.2414e22);
  const areaM2G = positiveFinite(qm) && positiveFinite(area) ? area : null;
  if (selected.length === 2) warnings.push('只有两个拟合点，R² 不能用于判断拟合可靠性。');
  if (!positiveFinite(c)) warnings.push('BET 常数 C 不为有限正值。');
  if (!positiveFinite(qm)) warnings.push('单层吸附量不为有限正值。');
  else if (areaM2G === null) warnings.push('BET 比表面积超出可计算范围。');
  const ordered = [...selected].sort((a, b) => a.pp0 - b.pp0);
  if (
    ordered.some(
      (p, i) => i > 0 && p.uptake * (1 - p.pp0) < ordered[i - 1].uptake * (1 - ordered[i - 1].pp0),
    )
  )
    warnings.push('q(1−p/p₀) 在拟合区间内并非单调不减。');
  const monolayerPP0 = c > 0 && Number.isFinite(c) ? 1 / (1 + Math.sqrt(c)) : null;
  if (
    monolayerPP0 !== null &&
    (monolayerPP0 < ordered[0].pp0 || monolayerPP0 > ordered.at(-1)!.pp0)
  )
    warnings.push('模型给出的单层压力在实际选点范围之外。');
  return {
    status: areaM2G === null ? 'invalid' : warnings.length ? 'warning' : 'ok',
    areaM2G,
    slopeError,
    interceptError,
    correlation:
      xy.length === 2
        ? 1
        : rSquared === null
          ? null
          : Math.sign(slope) * Math.sqrt(Math.max(0, rSquared)),
    areaErrorM2G: areaM2G === null ? null : areaM2G * Math.hypot(slopeError, interceptError) * qm,
    crossSectionNm2,
    qm: finiteOrNull(qm),
    c: finiteOrNull(c),
    slope: finiteOrNull(slope),
    intercept: finiteOrNull(intercept),
    rSquared: rSquared === null ? null : finiteOrNull(rSquared),
    fitPointCount: selected.length,
    betsiEnabled: false as const,
    monolayerPP0,
    selected,
    warnings,
  };
}
