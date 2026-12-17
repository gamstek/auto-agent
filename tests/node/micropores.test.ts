import assert from 'node:assert/strict';
import test from 'node:test';
import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { calculateIsotherm } from '../../corax/lib/report/calculate';
import { fitHk, matchHkAdsorbent } from '../../corax/lib/report/solvers/hk';
import { fitDubinin } from '../../corax/lib/report/solvers/dubinin';
import { readReport } from '../../corax/lib/report/sources/pdf';

const curve = (n: number) =>
  [0.0001, 0.0005, 0.001, 0.004, 0.01, 0.05].map((pp0) => ({
    pp0,
    uptake: 300 * 10 ** (-0.005 * (-Math.log10(pp0)) ** n),
  }));
test('DA recovers an interior exponent and reports a fixed fallback outside the physical range', async () => {
  const auto = await fitDubinin('DA', curve(1.7), {}, 'N2', 77.3, 0.0015468, 0.162);
  assert.equal(auto.exponent, 1.7);
  assert.ok(Math.abs(auto.capacityCm3StpG - 300) < 1e-8);
  for (const n of [1, 5]) {
    const fallback = await fitDubinin(
      'DA',
      curve(n),
      { fallbackExponent: 1.8 },
      'N2',
      77.3,
      0.0015468,
      0.162,
    );
    assert.equal(fallback.optimum, n);
    assert.equal(fallback.exponent, 1.8);
    assert.match(fallback.warnings[0], /60044/);
  }
});

test('fixed DA at n=2 agrees with DR across units and beta scales only the energy', async () => {
  const results = await calculateIsotherm(
    {
      gas: 'N2',
      temperatureK: 77.3,
      uptakeUnit: 'mmol/g',
      branches: {
        adsorption: curve(2).map((p) => ({ ...p, uptake: p.uptake / 22.414 })),
        desorption: [],
      },
    },
    { dr: {}, da: { exponent: 2, beta: 0.66 }, hk: { applyChengYangCorrection: true } },
    undefined,
    resolve('corax'),
  );
  const [hk, dr, da] = results;
  assert.match(hk.error ?? '', /60051/);
  assert.ok(dr.model === 'DR' && !dr.error && 'energyKJMol' in dr);
  assert.ok(da.model === 'DA' && !da.error && 'energyKJMol' in da);
  assert.equal(dr.microporeVolumeCm3G, da.microporeVolumeCm3G);
  assert.equal(dr.energyKJMol, da.energyKJMol * 2);
  assert.ok(Math.abs(dr.capacityCm3StpG - 300) < 1e-8);
});

test('Cheng-Yang validates the calibration, saturation and monotonicity separately', () => {
  const points = [0.001, 0.002, 0.02, 0.04, 0.08, 0.12, 0.16].map((pp0) => ({
    pp0,
    uptake: (100 * pp0) / (0.05 + pp0),
  }));
  const corrected = (rows: typeof points) =>
    fitHk(
      rows,
      { applyChengYangCorrection: true, isothermRange: [0.0001, 0.01] },
      'N2',
      77.3,
      0.0015468,
    );
  assert.ok(Math.abs(corrected(points).correction!.qm - 100) < 1e-8);
  assert.throws(() => corrected(points.map((p) => ({ ...p, uptake: p.pp0 ** 2 }))), /60052/);
  assert.throws(() => corrected([{ pp0: 0.0002, uptake: 101 }, ...points]), /60053/);
  const reversed = corrected([{ pp0: 0.0011, uptake: 95 }, ...points]);
  assert.ok(reversed.warnings.some((w) => w.startsWith('60054')));
  assert.ok(reversed.correction);
  assert.throws(() => fitHk(points, {}, 'KR', 77.3, 0.001), /势能参数/);
});

test('HK separates median bounds from non-unique crossings for multiple fluids', () => {
  for (const [gas, temp] of [
    ['N2', 77.3],
    ['AR', 87.3],
    ['CO2', 273.15],
  ] as const) {
    const fit = (values: number[]) =>
      fitHk(
        values.map((uptake, i) => ({ pp0: 0.02 + i * 0.02, uptake })),
        {},
        gas,
        temp,
        0.0015,
      );
    const bounded = fit([60, 90, 100]);
    assert.equal(bounded.medianAngstrom, null);
    assert.equal(bounded.medianUpperBoundAngstrom, bounded.distribution[0].widthAngstrom);
    const ambiguous = fit([20, 60, 40, 100]);
    assert.equal(ambiguous.medianStatus, 'ambiguous');
    assert.equal(ambiguous.medianAngstrom, null);
  }
});

const dir = process.env.SICOPE_MODEL_REFERENCE_DIR;
test('HK distinguishes slit geometry from solid dispersion and honours manually entered interaction', () => {
  assert.equal(matchHkAdsorbent('N2', 77.3, 6.036e-59, 3.4), 2);
  assert.equal(matchHkAdsorbent('N2', 77.3, 1.562e-58, 3.4), 3);
  const run = (currentAdsorbent: number, enteredInteractionParameter?: number) =>
    fitHk(
      curve(2).map((p, i) => ({ ...p, uptake: (i + 1) * 20 })),
      { currentAdsorbent, enteredInteractionParameter },
      'N2',
      77.3,
      0.0015468,
    );
  assert.equal(run(2).medianStatus, 'interpolated');
  assert.notEqual(run(2).medianAngstrom, run(3).medianAngstrom);
  assert.equal(run(3, 2.84e-43).medianAngstrom, run(2, 2.84e-43).medianAngstrom);
  assert.notEqual(run(2).medianAngstrom, run(2, 2.84e-43).medianAngstrom);
});
const smoothReport = process.env.SICOPE_SMOOTH_HK_PDF;
test(
  'SiCOPE smoothed slit table matches independent inversion across page breaks',
  { skip: !smoothReport },
  async () => {
    const { branches, hkPoints, sample } = await readReport(smoothReport!);
    const cylinder = { poreGeometry: 1, bSmoothDifferentials: true };
    const sf = fitHk(branches.adsorption, cylinder, 'N2', 77.3, 0.0015468);
    assert.equal(sf.medianAngstrom!.toFixed(3), '9.482');
    const printed = [
      5.721, 6.009, 6.219, 6.508, 6.738, 6.981, 7.222, 7.554, 7.798, 7.972, 8.216, 8.483, 8.787,
    ];
    printed.forEach((width, i) =>
      assert.ok(Math.abs(sf.distribution[i].widthAngstrom - width) < 0.0006),
    );
    for (const enteredInteractionParameter of [undefined, 2.84e-43]) {
      const corrected = fitHk(
        branches.adsorption,
        { ...cylinder, enteredInteractionParameter, applyChengYangCorrection: true },
        'N2',
        77.3,
        0.0015468,
      );
      assert.equal(corrected.correction?.pressureUnit, 'mmHg');
      assert.equal(corrected.fitPointCount, 28);
      assert.deepEqual(corrected.omittedDifferentialPP0, [0.144305541, 0.163280448]);
      assert.ok(corrected.warnings.some((w) => w.startsWith('60054')));
      assert.equal(corrected.totalPoreVolumeCm3G, sf.totalPoreVolumeCm3G);
    }
    const fit = fitHk(
      branches.adsorption,
      { currentAdsorbent: 2, bSmoothDifferentials: true },
      sample.gas!,
      sample.temperatureK!,
      0.0015468,
    );
    assert.ok(new Set(hkPoints.map((p) => p.page)).size > 1);
    assert.equal(hkPoints.length, fit.distribution.length);
    for (const [i, p] of hkPoints.entries()) {
      const row = fit.distribution[i];
      assert.ok(p.smoothed);
      assert.equal(row.pp0, p.pp0);
      assert.equal(+row.widthAngstrom.toFixed(3), p.width);
      assert.equal(+row.cumulativeCm3G.toFixed(4), p.cumulativeVolume);
      assert.equal(+row.differential.toFixed(4), p.differentialVolume);
    }
  },
);
test('SiCOPE micropore summaries from the adsorption branch alone', { skip: !dir }, async () => {
  const file = (await readdir(dir!)).find((f) => f.includes('HK-狭缝'))!;
  const { branches } = await readReport(join(dir!, file));
  for (const [poreGeometry, expected] of [4.692, 8.054, 12.311].entries()) {
    const result = fitHk(branches.adsorption, { poreGeometry }, 'N2', 77.3, 0.0015468);
    assert.equal(result.fitPointCount, 26);
    assert.equal(+result.medianAngstrom!.toFixed(3), expected);
    assert.equal(+result.totalPoreVolumeCm3G.toFixed(6), 0.524341);
  }
  for (const model of ['DR', 'DA'] as const) {
    const r = await fitDubinin(model, branches.adsorption, {}, 'N2', 77.3, 0.0015468, 0.162);
    assert.equal(+r.microporeVolumeCm3G.toFixed(6), model === 'DR' ? 0.50538 : 0.542875);
    assert.equal(r.exponent, model === 'DR' ? 2 : 1.5786);
    assert.ok(Math.abs(r.energyKJMol - (model === 'DR' ? 23.083953 : 23.25669)) < 0.0001);
  }
});
