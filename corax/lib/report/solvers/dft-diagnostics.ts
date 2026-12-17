import type { fitNldft } from './nldft';
import type { Point } from '../isotherm';
import { isothermFeatures } from '../isotherm-features';
import type { calculateIsotherm } from '../calculate';
import { stpVolumePerMmol, type Isotherm } from '../isotherm';

// Trapezoidal mean squared uptake residual per log-pressure interval.
function logPressureError(rows: { pp0: number; residual: number }[]) {
  const low = rows.filter((p) => p.pp0 > 0 && p.pp0 <= 0.2).sort((a, b) => a.pp0 - b.pp0);
  if (low.length < 2) return null;
  let integral = 0,
    span = 0;
  for (let i = 1; i < low.length; i++) {
    const left = low[i - 1],
      right = low[i];
    const width = Math.log(right.pp0) - Math.log(left.pp0);
    integral += (width * (left.residual ** 2 + right.residual ** 2)) / 2;
    span += width;
  }
  return span > 0
    ? {
        pressureRange: [low[0].pp0, low.at(-1)!.pp0],
        count: low.length,
        rmse: Math.sqrt(integral / span),
      }
    : null;
}

export function dftDiagnostics(
  result: Awaited<ReturnType<typeof fitNldft>>,
  adsorption: Point[],
  transitions: number[],
) {
  const { distribution: bins, totalPoreVolumeCm3G: total } = result;
  const first = bins[0].widthAngstrom,
    last = bins.at(-1)!.widthAngstrom;
  const pp = result.fit.map((p) => p.pp0),
    min = Math.min(...pp),
    max = Math.max(...pp);
  const indices = transitions
    .slice(0, bins.length)
    .flatMap((p, i) => (p >= min && p <= max ? [i] : []));
  const [lower, upper] =
    'supportAngstrom' in result
      ? result.supportAngstrom
      : [bins[indices[0]]?.widthAngstrom, bins[indices.at(-1)!]?.widthAngstrom];
  const coverage =
    lower !== undefined && upper !== undefined && Math.min(last, upper) > lower
      ? [lower / 10, Math.min(last, upper) / 10]
      : null;
  const baseline =
    'supportBaseline' in result
      ? result.supportBaseline
      : (bins[indices[0] - 1]?.cumulativeCm3G ?? 0);
  const volume =
    !result.converged || !coverage || coverage[0] >= 2 || coverage[1] < 2
      ? null
      : 'volumeThrough20Angstrom' in result
        ? result.volumeThrough20Angstrom
        : bins.reduce((sum, b) => sum + (b.widthAngstrom <= 20 ? b.poreVolumeCm3G : 0), 0);
  const features = isothermFeatures(adsorption, [], 'cm3(STP)/g');
  const around20 = bins.flatMap((b, i) => {
    if (b.widthAngstrom < 15 || b.widthAngstrom > 30) return [];
    const width = b.widthAngstrom - (bins[i - 1]?.widthAngstrom ?? 0);
    const density =
      'dvDWidthAngstrom' in b
        ? b.dvDWidthAngstrom
        : width > 0 && i > 0
          ? b.poreVolumeCm3G / width
          : null;
    return [{ widthAngstrom: b.widthAngstrom, dvDWidthAngstrom: density }];
  });
  return {
    distributionRangeNm: [first / 10, last / 10],
    coverage,
    baseline,
    partialLower: baseline > 0 || lower > first,
    modelIntegralThrough2NmCm3G: volume,
    microporeVolumeThrough2NmCm3G: volume === null ? null : Math.max(0, volume - baseline),
    microporeFraction: volume !== null && total > 0 ? Math.max(0, volume - baseline) / total : null,
    adsorptionAtPointTwo: features.pressureSamples.find((p) => p.pp0 === 0.2),
    fractionReference: features.fractionReference,
    lowPressureLogWeighted: logPressureError(result.fit),
    around20,
  };
}

type Fit = Extract<
  Awaited<ReturnType<typeof calculateIsotherm>>[number],
  { model: 'NLDFT'; fitPointCount: number }
>;
export function commonGrid(data: Isotherm, entries: { id: string; result: Fit }[]) {
  const comparisons = [];
  for (const branch of ['adsorption', 'desorption'] as const) {
    const models = entries
      .filter((e) => e.result.branch === branch && e.result.converged)
      .map(({ id, result }) => ({
        id,
        modelId: result.kernel.modelId,
        lambda: result.lambda,
        curve: result.fit.slice().sort((a, b) => a.pp0 - b.pp0),
      }));
    if (models.length < 2) continue;
    const lo = Math.max(...models.map((m) => m.curve[0].pp0)),
      hi = Math.min(...models.map((m) => m.curve.at(-1)!.pp0));
    const measured = data.branches[branch]
      .filter((p) => p.uptake > 0 && p.pp0 >= lo && p.pp0 <= hi)
      .sort((a, b) => a.pp0 - b.pp0);
    if (new Set(measured.map((p) => p.pp0)).size < 2) {
      comparisons.push({
        branch,
        count: measured.length,
        reason: '共同压力区间不足两个不同实测压力点。',
      });
      continue;
    }
    const factor = data.uptakeUnit === 'mmol/g' ? stpVolumePerMmol : 1;
    comparisons.push({
      branch,
      unit: 'cm3(STP)/g',
      interpolation: 'linear-in-log-pressure',
      count: measured.length,
      pressures: measured.map((p) => p.pp0),
      models: models.map(({ curve, ...meta }) => {
        let i = 1;
        const rows = measured.map(({ pp0, uptake }) => {
          while (curve[i].pp0 < pp0) i++;
          const a = curve[i - 1],
            b = curve[i];
          const fitted =
            b.pp0 === pp0
              ? b.fitted
              : a.fitted +
                ((b.fitted - a.fitted) * Math.log(pp0 / a.pp0)) / Math.log(b.pp0 / a.pp0);
          return { pp0, fitted, residual: uptake * factor - fitted };
        });
        return {
          ...meta,
          predictions: rows.map((p) => p.fitted),
          rmse: Math.sqrt(rows.reduce((s, p) => s + p.residual ** 2, 0) / rows.length),
          lowPressureLogWeighted: logPressureError(rows),
        };
      }),
    });
  }
  return comparisons;
}
