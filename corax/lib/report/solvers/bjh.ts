import type { Branch, Point } from '../isotherm';
import { filmAngstrom, type Film } from './linear-models';
import { inReportRange } from './report-range';

export type BjhParameters = {
  branch: Branch;
  minPP0?: number;
  maxPP0?: number;
  minDiameterNm?: number;
  maxDiameterNm?: number;
  thickness?: Film;
  rangeMode?: 'query' | 'adjacent' | 'all';
  cumulative?: 'ascending' | 'descending';
  correction?: 'standard' | 'kjs';
  fraction?: number;
  kelvinFactorNm?: number;
};

export function fitBjh(
  points: Point[],
  parameters: BjhParameters,
  density: number,
  kelvinFactorNm: number,
  adsorptionTurningPoint?: Point,
) {
  const {
    branch,
    minPP0 = 0.1,
    maxPP0 = 0.995,
    minDiameterNm = 1.7,
    maxDiameterNm = 300,
    thickness = 'harkins-jura',
    correction = 'standard',
    fraction = 0,
    rangeMode = parameters.minPP0 !== undefined || parameters.maxPP0 !== undefined
      ? 'query'
      : 'adjacent',
    cumulative = 'descending',
  } = parameters;
  if (!(minPP0 < maxPP0 && maxPP0 < 1 && minDiameterNm < maxDiameterNm))
    throw new Error('BJH 相对压力或孔径范围无效。');
  if (!(density > 0 && kelvinFactorNm > 0))
    throw new Error('BJH 需要正的液体体积换算系数及 Kelvin 系数。');
  if (branch === 'desorption' && fraction !== 0) throw new Error('BJH 分数修正仅用于吸附支。');
  if (rangeMode !== 'query' && (parameters.minPP0 !== undefined || parameters.maxPP0 !== undefined))
    throw new Error('限定 BJH 压力范围时应使用 query 模式。');
  if (
    rangeMode === 'all' &&
    (parameters.minDiameterNm !== undefined || parameters.maxDiameterNm !== undefined)
  )
    throw new Error('BJH 全范围模式不接受指定孔径区间。');
  const film = (p: number) => filmAngstrom(p, thickness) / 10;
  const offset = correction === 'kjs' ? 0.3 : 0;
  const effectiveFactor = kelvinFactorNm / (1 + fraction);
  const turning = branch === 'desorption' ? adsorptionTurningPoint : undefined;
  const all = (turning ? [turning, ...points] : points)
    .filter((p) => p.pp0 > 0 && p.pp0 < 0.9998)
    .sort((a, b) => b.pp0 - a.pp0)
    .map((point) => {
      const t = film(point.pp0),
        rk = -effectiveFactor / Math.log(point.pp0) + offset;
      return { ...point, t, rk, width: 2 * (t + rk), shared: point === turning };
    });
  const upper = Math.max(1.11, maxDiameterNm);
  let selected;
  if (rangeMode === 'adjacent') {
    // Earlier desktop builds include the bracketing endpoints of boundary bins.
    const start = all.findIndex((p) => p.width <= upper),
      end = all.reduce((last, p, i) => (p.width >= minDiameterNm ? i : last), -1);
    selected = start < 0 || end < 0 ? [] : all.slice(Math.max(0, start - 1), end + 2);
  } else
    selected = all.filter((p) =>
      rangeMode === 'all'
        ? inReportRange(p.width, 0.1, Infinity)
        : inReportRange(p.pp0, minPP0, maxPP0) && inReportRange(p.width, minDiameterNm, upper),
    );
  if (selected.length < 3)
    throw new Error('BJH 需要所选范围内至少三个有效点（含合格的共享转折点）。');
  if (selected.some((point, i) => i && point.pp0 === selected[i - 1].pp0))
    throw new Error('BJH 压力范围内有重复相对压力点，请确认选点。');
  const sharedTurningPoint = selected.some((p) => p.shared);
  const measuredPointCount = selected.length - Number(sharedTurningPoint);
  let reversedSteps = 0;
  let reversedUptake = 0;
  for (let i = 1; i < selected.length; i++) {
    const rise = selected[i].uptake - selected[i - 1].uptake;
    if (rise > 0) {
      reversedSteps++;
      reversedUptake += rise;
    }
  }
  const rows = selected;
  const bins: {
    highPP0: number;
    lowPP0: number;
    diameterNm: number;
    highDiameterNm: number;
    lowDiameterNm: number;
    dvDDiameter: number;
    poreVolumeCm3G: number;
    areaM2G: number;
    dvDLogDiameter: number;
  }[] = [];
  let skippedSteps = 0;
  let before = rows[0];
  for (const curr of rows.slice(1)) {
    const measured = density * Math.abs(before.uptake - curr.uptake);
    const dt = Math.abs(before.t - curr.t);
    const filmLoss = bins.reduce((sum, bin) => {
      const radius = bin.diameterNm / 2;
      return (
        sum +
        (bin.poreVolumeCm3G * ((radius - before.t + dt) ** 2 - (radius - before.t) ** 2)) /
          radius ** 2
      );
    }, 0);
    const condensed = measured - filmLoss;
    if (!(condensed > 0)) {
      skippedSteps++;
      // On adsorption let the next point account for the unallocated step.
      if (branch === 'desorption') before = curr;
      continue;
    }
    // Standard/KJS Kelvin weighting and film correction follow the G12 equations.
    const core = ((before.rk + curr.rk) * before.rk * curr.rk) / (before.rk ** 2 + curr.rk ** 2);
    const p = Math.exp(-effectiveFactor / (core - offset));
    // G12 uses a float literal for the Halsey exponent only at the mean
    // pressure; the two endpoint films use the double-precision exponent.
    const meanFilm =
      thickness === 'halsey' ? (3.54 * (-5 / Math.log(p)) ** Math.fround(0.333)) / 10 : film(p);
    const radius = core + meanFilm;
    const diameterNm = 2 * radius;
    const poreVolumeCm3G = condensed * (radius / core) ** 2;
    const areaM2G = (4000 * poreVolumeCm3G) / diameterNm;
    const dvDLogDiameter = poreVolumeCm3G / Math.log10((before.rk + before.t) / (curr.rk + curr.t));
    if (
      ![diameterNm, poreVolumeCm3G, areaM2G, dvDLogDiameter].every(
        (v) => Number.isFinite(v) && v > 0,
      )
    )
      throw new Error('BJH 孔径或体积计算无效。');
    bins.push({
      highDiameterNm: 2 * (before.rk + before.t),
      lowDiameterNm: 2 * (curr.rk + curr.t),
      dvDDiameter: poreVolumeCm3G / (2 * (before.rk + before.t - (curr.rk + curr.t))),
      highPP0: before.pp0,
      lowPP0: curr.pp0,
      diameterNm,
      poreVolumeCm3G,
      areaM2G,
      dvDLogDiameter,
    });
    before = curr;
  }
  let totalPoreVolumeCm3G = 0,
    totalAreaM2G = 0;
  if (cumulative === 'ascending') bins.reverse();
  const distribution = bins
    .filter(
      (bin) => rangeMode !== 'adjacent' || inReportRange(bin.diameterNm, minDiameterNm, upper),
    )
    .map((bin) => ({
      ...bin,
      cumulativeCm3G: (totalPoreVolumeCm3G += bin.poreVolumeCm3G),
      cumulativeAreaM2G: (totalAreaM2G += bin.areaM2G),
    }));
  if (!distribution.length) throw new Error('所选 BJH 孔径范围未得到有效的正孔容分布。');
  return {
    method: 'g12-bjh-cylindrical-v2',
    parameters: {
      branch,
      rangeMode,
      cumulative,
      ...(rangeMode === 'query' ? { minPP0, maxPP0 } : {}),
      minDiameterNm: rangeMode === 'all' ? 0.1 : minDiameterNm,
      maxDiameterNm: upper,
      thickness,
      correction,
      fraction,
      kelvinFactorNm,
      densityConversionFactor: density,
    },
    fitPointCount: selected.length,
    measuredPointCount,
    sharedTurningPoint,
    actualPressureRange: [selected.at(-1)!.pp0, selected[0].pp0],
    skippedSteps,
    reversedSteps,
    totalPoreVolumeCm3G,
    totalAreaM2G,
    distribution,
    warnings: [
      'BJH 使用圆柱孔 Kelvin 模型，不用于定量解释微孔。',
      ...(reversedSteps
        ? [
            `${reversedSteps} 个压力间隔有反向波动；累计反向吸附量为 ${Number(reversedUptake.toPrecision(4))} cm³(STP)/g。`,
          ]
        : []),
      ...(skippedSteps ? [`${skippedSteps} 个压力间隔未产生可分配的正孔容。`] : []),
    ],
  };
}
