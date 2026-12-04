import type { Point, UptakeUnit } from './isotherm';

const targets = [0.01, 0.1, 0.2, 0.45, 0.9, 0.99];
const valid = (p: Point) =>
  Number.isFinite(p.pp0) && p.pp0 > 0 && p.pp0 <= 1.1 && Number.isFinite(p.uptake) && p.uptake >= 0;
const evidence = (p: Point) => ({ pp0: p.pp0, uptake: p.uptake });

/** Observations only. Neither interpolation nor sorting may create measured
 * points, bridge a pressure reversal, or feed a fitted isotherm back to a solver. */
export function isothermFeatures(
  ads: Point[],
  des: Point[],
  unit: UptakeUnit,
  gas?: string,
  temperatureK?: number,
) {
  const rows = ads.filter(valid);
  const max = rows.reduce((v, p) => Math.max(v, p.pp0), -Infinity);
  const peak = rows.filter((p) => p.pp0 === max);
  const reference =
    peak.length && peak.every((p) => p.uptake === peak[0].uptake) && peak[0].uptake > 0
      ? evidence(peak[0])
      : null;
  const ratio = (q: number) => (reference ? q / reference.uptake : null);
  const pressures = targets.map((pp0) => {
    const exact = rows.filter((p) => p.pp0 === pp0);
    if (exact.length) {
      const q = exact[0].uptake;
      return exact.every((p) => p.uptake === q)
        ? { pp0, status: 'measured', uptake: q, fraction: ratio(q) }
        : { pp0, status: 'ambiguous', uptake: null, fraction: null };
    }
    const brackets = [];
    for (let i = 1; i < ads.length; i++) {
      const a = ads[i - 1],
        b = ads[i];
      if (!valid(a) || !valid(b) || !(Math.min(a.pp0, b.pp0) < pp0 && pp0 < Math.max(a.pp0, b.pp0)))
        continue;
      brackets.push([a, b]);
    }
    if (!brackets.length) return { pp0, status: 'uncovered', uptake: null, fraction: null };
    if (brackets.length !== 1 || brackets[0][0].pp0 >= brackets[0][1].pp0)
      return { pp0, status: 'ambiguous', uptake: null, fraction: null };
    const [a, b] = brackets[0];
    const q = a.uptake + ((b.uptake - a.uptake) * (pp0 - a.pp0)) / (b.pp0 - a.pp0);
    return {
      pp0,
      status: 'linear-estimate',
      uptake: q,
      fraction: ratio(q),
      bracket: [evidence(a), evidence(b)],
    };
  });
  // A pressure band alone is not evidence of cavitation. Return the observed
  // steepest positive loss and its endpoints; avoid an unvalidated cutoff.
  const applicable =
    /^(N2|N₂|nitrogen)$/i.test(gas?.trim() ?? '') &&
    temperatureK !== undefined &&
    Math.abs(temperatureK - 77.35) <= 1;
  let steepest: null | {
      from: Point;
      to: Point;
      uptakeLoss: number;
      lossPerRelativePressure: number;
    } = null,
    intervals = 0;
  if (applicable)
    for (let i = 1; i < des.length; i++) {
      const a = des[i - 1],
        b = des[i];
      if (!valid(a) || !valid(b) || a.pp0 > 0.5 || b.pp0 < 0.42 || a.pp0 <= b.pp0) continue;
      intervals++;
      const loss = a.uptake - b.uptake;
      const slope = loss / (a.pp0 - b.pp0);
      if (loss > 0 && (!steepest || slope > steepest.lossPerRelativePressure))
        steepest = {
          from: evidence(a),
          to: evidence(b),
          uptakeLoss: loss,
          lossPerRelativePressure: slope,
        };
    }
  return {
    unit,
    fractionReference: reference,
    pressureSamples: pressures,
    cavitationScreen: {
      rule: 'BJH-001',
      pressureRange: [0.42, 0.5],
      status: !applicable ? 'not-applicable' : !intervals ? 'insufficient-coverage' : 'observed',
      intervals,
      steepest,
    },
  };
}
