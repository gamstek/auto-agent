import type { CalculationOptions } from '../contracts';
import type { Point } from '../isotherm';
import { regress } from './linear-models';
import { inReportRange } from './report-range';
import { smoothPressures } from './hk-smoothing';

// Diameters in Å, polarizability/susceptibility in cm³, surface density in cm⁻².
type Species = [number, number, number, number, number];
const solids: Species[] = [
  [2.6, 2.232, 2.5e-24, 1.3e-29, 1.48e15],
  [2.76, 2.369, 2.5e-24, 1.3e-29, 1.31e15],
  [3.4, 2.918, 1.02e-24, 1.05e-29, 3.845e15],
  [3.4, 2.918, 1.02e-24, 1.35e-28, 3.845e15],
  [3.04, 2.609, 8.5e-25, 1.94e-29, 3.75e15],
];
function adsorptive(gas: string, temp: number): Species {
  if (gas === 'N2') return [3, 2.574, 1.76e-24, 3.6e-29, 6.71e14];
  if (gas === 'AR') return [2.95, 2.53, 1.63e-24, 3.22e-29, 7.608e14];
  if (gas === 'CO2') {
    const density = [
      [273.15, 5.45e14],
      [298.15, 4.567e14],
      [195.15, 7.697e14],
    ].find(([k]) => Math.abs(temp - k) <= 1);
    if (density) return [3.23, 2.77, 2.7e-24, 5e-29, density[1]];
  }
  throw new Error('该气体或温度缺少 HK 吸附质势能参数。');
}

// Saito–Foley: fold the radial power into each recurrence for numerical stability.
function cylinder(t: number) {
  const u = 1 - t;
  let repulsion = (21 / 32) * t ** 10,
    attraction = t ** 4,
    sum = repulsion - attraction;
  for (let k = 1; k <= 4096; k++) {
    repulsion *= (u * (1 + 4.5 / k)) ** 2;
    attraction *= (u * (1 + 1.5 / k)) ** 2;
    sum += (repulsion - attraction) / (k + 1);
    if ((repulsion + attraction) / (k + 1) < 1e-14) return 0.75 * Math.PI * sum;
  }
  throw new Error('SF 圆柱孔级数未收敛。');
}

function potential(
  geometry: number,
  solid: Species,
  fluid: Species,
  temperature: number,
  entered?: number,
) {
  const [ds, zs, as, cs, ns] = solid,
    [da, za, aa, ca, na] = fluid;
  const d = (ds + da) / 2,
    sigma = (zs + za) / 2;
  const mc2 = 8.183e-7; // erg
  const wall = (ns * 6 * mc2 * as * aa) / (as / cs + aa / ca),
    guest = na * 1.5 * mc2 * aa * ca;
  const scale = 1e32 / (1.380649e-16 * temperature);
  const integral = (x: number) => sigma ** 6 / (9 * x ** 9) - 1 / (3 * x ** 3);
  const interactionParameter = entered ?? wall + guest;
  const evaluate = (width: number) => {
    const gap = width - da;
    if (geometry === 0)
      return (scale * interactionParameter * (integral(d) - integral(d + gap))) / gap;
    // SiCOPE reports R - ds for spheres, 2R - ds for cylinders.
    const radius = (width + ds) / (geometry === 1 ? 2 : 1),
      t = d / radius;
    if (geometry === 1) return (scale * interactionParameter * cylinder(t)) / d ** 4;
    // Cheng–Yang spherical cavity: integrate both dispersion terms over the accessible volume.
    const population = (wall * radius ** 2) / d ** 6 + (guest * (radius - d) ** 2) / da ** 6;
    const delta = (n: number) => t ** -n - (2 - t) ** -n;
    const attractive = t ** 6 * (delta(3) / 12 - delta(2) / 8);
    const repulsive = t ** 12 * (delta(9) / 90 - delta(8) / 80);
    return (scale * 6 * Math.PI * population * (repulsive - attractive)) / (1 - t) ** 3;
  };
  return {
    evaluate,
    interactionParameter,
    solidDispersion: wall / ns,
    fluidDispersion: guest / na,
  };
}

// A slit heading describes geometry only. Match a preset by its printed physical
// parameters at the report's precision, never by the resulting pore width.
export function matchHkAdsorbent(gas: string, temp: number, dispersion: number, diameter: number) {
  if (!['N2', 'AR', 'CO2'].includes(gas)) return;
  let fluid: Species;
  try {
    fluid = adsorptive(gas, temp);
  } catch {
    return;
  }
  const matches = solids.flatMap((solid, id) =>
    solid[0] === diameter &&
    Number(potential(0, solid, fluid, temp).solidDispersion.toPrecision(4)) === dispersion
      ? [id]
      : [],
  );
  if (matches.length === 1) return matches[0];
}

// Instrument slit inversion brackets the centre-to-centre distance, not free width.
function slitInverse(evaluate: (width: number) => number, ds: number, da: number) {
  return (target: number) => {
    let lo = (ds + da) / 2 + 1e-8,
      hi = 30;
    for (let i = 0; i < 50; i++) {
      const mid = (lo + hi) / 2;
      if (evaluate(mid - ds) > target) hi = mid;
      else lo = mid;
    }
    if (hi - ds <= da) return 0;
    if (hi >= 30 - 1e-10) return inverse(evaluate, da)(target);
    return hi - ds;
  };
}

// Find the increasing branch past the minimum of the interaction potential.
function inverse(evaluate: (width: number) => number, diameter: number) {
  let a = diameter + 0.001,
    b = diameter * 3;
  for (let i = 0; i < 48; i++) {
    const step = (b - a) / 3;
    if (evaluate(a + step) < evaluate(b - step)) b -= step;
    else a += step;
  }
  const minimum = evaluate(b);
  return (target: number) => {
    if (target < minimum) return null;
    let lo = b,
      hi = 2 * b;
    while (evaluate(hi) < target) {
      hi *= 2;
      if (hi > 512) throw new Error('孔宽超出 HK 求解范围，请缩小压力上限。');
    }
    for (let i = 0; i < 48; i++) {
      const mid = (lo + hi) / 2;
      if (evaluate(mid) < target) lo = mid;
      else hi = mid;
    }
    return hi;
  };
}

function calibration(points: Point[], start: number, end: number) {
  const rows = points.filter((p) => inReportRange(p.pp0, start, end) && p.uptake > 0 && p.pp0 < 1);
  if (new Set(rows.map((p) => p.pp0)).size < 4)
    throw new Error('60051：Cheng-Yang 校正需要至少 4 个不同压力的有效点。');
  try {
    // G12 filters by relative pressure but regresses absolute pressure against P/Q.
    const absolute = rows.every((p) => p.pressureMmHg !== undefined && p.pressureMmHg > 0);
    const fit = regress(
      rows.map((p) => {
        const x = absolute ? p.pressureMmHg! : p.pp0;
        return { ...p, x, y: x / p.uptake };
      }),
    );
    if (fit.slope > 0 && fit.correlation > 0.98 && Number.isFinite(1 / fit.slope))
      return {
        qm: 1 / fit.slope,
        correlation: fit.correlation,
        start,
        end,
        count: rows.length,
        pressureUnit: absolute ? 'mmHg' : 'P/P0',
      };
  } catch {
    /* A degenerate fit also fails the Langmuir gate. */
  }
  throw new Error('60052：Cheng-Yang 校正要求 Langmuir 相关系数大于 0.98 且单层容量为正。');
}

export function fitHk(
  points: Point[],
  options: NonNullable<CalculationOptions['hk']>,
  gas: string,
  temperature: number,
  density: number,
) {
  const {
    poreGeometry = 0,
    currentAdsorbent = 2,
    isothermRange = [1e-9, 0.18],
    applyChengYangCorrection = false,
    HKRangeStart = 0.02,
    HKRangeEnd = Math.max(0.2, isothermRange[1]),
  } = options;
  const [min, max] = isothermRange;
  if (min >= max || max >= 1) throw new Error('请核对 HK 相对压力区间。');
  const rows = points
    .filter((p) => p.pp0 >= min && p.pp0 <= max && p.uptake > 0)
    .sort((a, b) => a.pp0 - b.pp0);
  const fluid = adsorptive(gas, temperature);
  if (rows.length < 2) throw new Error('HK 区间内可反解孔宽的点不足两个。');
  if (poreGeometry === 2 && options.enteredInteractionParameter !== undefined)
    throw new Error('球形孔只支持按物性计算相互作用参数。');
  const { evaluate, ...interaction } = potential(
    poreGeometry,
    solids[currentAdsorbent],
    fluid,
    temperature,
    options.enteredInteractionParameter,
  );
  const solve =
    poreGeometry === 0
      ? slitInverse(evaluate, solids[currentAdsorbent][0], fluid[0])
      : inverse(evaluate, poreGeometry === 2 ? 5 - solids[currentAdsorbent][0] : fluid[0]);
  const correction = applyChengYangCorrection
    ? calibration(points, HKRangeStart, HKRangeEnd)
    : undefined;
  if (correction && rows.some((p) => p.uptake >= correction.qm))
    throw new Error('60053：校正单层容量必须大于区间内最大吸附量。');
  const warnings: string[] = [];
  if (correction?.pressureUnit === 'P/P0')
    warnings.push('缺少完整绝对压力，校正单层容量按相对压力拟合。');
  const reversals: number[] = [];
  const distribution = [];
  let previous = 0,
    volume = 0,
    excluded = 0;
  const smoothed = options.bSmoothDifferentials ? smoothPressures(rows) : undefined;
  let smoothPrevious = 0,
    previousQ = 0;
  for (const [i, { pp0, uptake, pressureMmHg }] of rows.entries()) {
    const theta = correction ? uptake / correction.qm : 0;
    const shift = theta ? 1 + Math.log1p(-theta) / theta : 0;
    const widthAngstrom = solve(Math.log(pp0) + shift);
    if (widthAngstrom === null) {
      excluded++;
      continue;
    }
    if (widthAngstrom <= previous && previous > 0 && !correction)
      throw new Error('HK 孔宽重复，请检查压力点。');
    const cumulativeCm3G = widthAngstrom ? uptake * density : 0;
    const smoothWidth = smoothed ? solve(Math.log(smoothed[i]) + shift) : widthAngstrom;
    if (smoothWidth === null || (!correction && smoothWidth < smoothPrevious))
      throw new Error('HK 平滑后孔宽无效。');
    if (correction && (widthAngstrom < previous || smoothWidth < smoothPrevious))
      reversals.push(pp0);
    const differential = smoothed
      ? smoothWidth === smoothPrevious
        ? 0
        : ((uptake - previousQ) * density) / (smoothWidth - smoothPrevious)
      : widthAngstrom && widthAngstrom !== previous
        ? (cumulativeCm3G - volume) / (widthAngstrom - previous)
        : 0;
    smoothPrevious = smoothWidth;
    previousQ = uptake;
    if (!Number.isFinite(differential)) throw new Error('HK 微分孔容超出有效范围。');
    distribution.push({ pp0, pressureMmHg, uptake, widthAngstrom, cumulativeCm3G, differential });
    previous = widthAngstrom;
    volume = cumulativeCm3G;
  }
  const valid = distribution.filter((p) => p.widthAngstrom > 0);
  if (valid.length < 2) throw new Error('HK 区间内可反解孔宽的点不足两个。');
  if (reversals.length)
    warnings.push(
      `60054：校正孔宽出现回折，涉及 ${reversals.length} 个点。保留累计孔容，平滑微分表略去负值行。`,
    );
  if (smoothed && distribution.length >= 3)
    distribution[0].differential = Math.max(
      0,
      2 * distribution[1].differential - distribution[2].differential,
    );
  if (valid.length < distribution.length)
    warnings.push('低压端无有效孔宽的行按仪器表格记零，不参与中值孔径插值。');
  if (excluded) warnings.push(`${excluded} 个低压点低于势能曲线可解范围。`);
  const index = valid.findIndex((p) => p.cumulativeCm3G >= volume / 2);
  const hi = valid[index],
    lo = valid[index - 1];
  // Interpolate on the log-volume/log-width curve at half the terminal volume.
  const instrumentMedianAngstrom = lo
    ? lo.widthAngstrom *
      (hi.widthAngstrom / lo.widthAngstrom) **
        (Math.log(volume / 2 / lo.cumulativeCm3G) / Math.log(hi.cumulativeCm3G / lo.cumulativeCm3G))
    : hi.widthAngstrom;
  const half = volume / 2;
  const ambiguous = distribution.some(
    (p, i, all) => i > 0 && all[i - 1].cumulativeCm3G >= half && p.cumulativeCm3G <= half,
  );
  const medianStatus = ambiguous
    ? 'ambiguous'
    : !lo && hi.cumulativeCm3G > half
      ? 'upper-bound'
      : 'interpolated';
  if (ambiguous) warnings.push('半孔容位置不唯一，无法确定中值孔径。');
  else if (medianStatus === 'upper-bound')
    warnings.push('首点累计孔容超过半孔容，仅能给出中值孔径上限。');
  if (distribution.some((p, i, all) => i > 0 && p.cumulativeCm3G < all[i - 1].cumulativeCm3G))
    warnings.push('累计孔容存在下降段，请核对吸附支。');
  return {
    model: 'HK' as const,
    poreGeometry,
    currentAdsorbent,
    ...interaction,
    interactionSource: options.enteredInteractionParameter === undefined ? 'computed' : 'entered',
    bSmoothDifferentials: !!smoothed,
    pressureRange: isothermRange,
    correction,
    reversals,
    omittedDifferentialPP0: smoothed
      ? distribution.filter((p) => p.differential < 0).map((p) => p.pp0)
      : [],
    fitPointCount: distribution.length,
    medianStatus,
    instrumentMedianAngstrom,
    medianUpperBoundAngstrom: medianStatus === 'upper-bound' ? hi.widthAngstrom : null,
    medianAngstrom: medianStatus === 'interpolated' ? instrumentMedianAngstrom : null,
    totalPoreVolumeCm3G: volume,
    distribution,
    warnings,
  };
}
