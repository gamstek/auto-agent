import assert from 'node:assert/strict';
import test from 'node:test';
import { fitLangmuir, fitTPlot, filmAngstrom } from '../../corax/lib/report/solvers/linear-models';
import { fitBet, singlePointBet } from '../../corax/lib/report/solvers/bet';
import { fitBjh } from '../../corax/lib/report/solvers/bjh';

test('G12 report examples: BET uses the raw transform after six-place range selection', () => {
  const a = { pp0: 0.1, uptake: 10 / 1.71 },
    b = { pp0: 0.2, uptake: 10 / 1.12 };
  const result = fitBet([a, b]);
  assert.ok(Math.abs(result.areaM2G! - 43.52578) < 0.00001);
  assert.ok(Math.abs(result.c! - 10) < 1e-10);
  assert.equal(result.areaErrorM2G, 0);
  const boundary = fitBet([
    { pp0: 0.0449996, uptake: 4 },
    a,
    { pp0: 0.3, uptake: 0 },
    { pp0: 0.3100006, uptake: 22 },
  ]);
  assert.deepEqual(
    boundary.selected.map((p) => p.pp0),
    [0.0449996, 0.1, 0.3],
  );
  assert.equal(
    singlePointBet(
      [
        { ...a, targetPP0: 0.3 },
        { pp0: 0.3, uptake: 8 },
        { ...b, targetPP0: 0.3 },
      ],
      0.162,
    )?.measuredPP0,
    0.2,
  );
});

test('single-point BET keeps the measured pressure for numeric and Rouquerol selections', () => {
  const points = [
    { pp0: 0.05, uptake: 80 },
    { pp0: 0.12, uptake: 100 },
    { pp0: 0.29, uptake: 110, targetPP0: 0.3 },
  ];
  assert.equal(singlePointBet(points, 0.162)?.measuredPP0, 0.29);
  assert.equal(singlePointBet(points, 0.162, 0.06)?.measuredPP0, 0.05);
  const peak = singlePointBet(points, 0.162, 'rouquerol');
  assert.equal(peak?.measuredPP0, 0.12);
  assert.equal(peak?.qm, 88);
});

test('Rouquerol stops before a larger condensation peak and needs a descending neighbour', () => {
  const points = [0.05, 0.1, 0.15, 0.4, 0.95].map((pp0, i) => ({
    pp0,
    uptake: [60, 100, 103, 180, 200][i],
  }));
  const peak = singlePointBet(points, 0.162, 'rouquerol');
  assert.equal(peak?.measuredPP0, 0.1);
  assert.equal(peak?.globalMaximumPP0, 0.4);
  assert.equal(singlePointBet(points.slice(0, 2), 0.162, 'rouquerol'), null);
});

test('Langmuir filters in mmHg rather than relative pressure and keeps the original precision', () => {
  const p = [0.0009996, 20, 150, 760, 760.000001].map((pressureMmHg) => ({
    pressureMmHg,
    pp0: pressureMmHg / 780,
    uptake: (100 * pressureMmHg) / (pressureMmHg + 10),
  }));
  const fit = fitLangmuir(p, {}, 0.162);
  assert.deepEqual(
    fit.fitRows.map((p) => p.x),
    [0.0009996, 20, 150, 760],
  );
  assert.ok(Math.abs(fit.qm - 100) < 1e-8);
  assert.equal(fit.windowUnit, 'mmHg');
});

test('Langmuir intersects absolute ranges and excludes by original adsorption ordinal', () => {
  const points = [1, 10, 20, 30, 40.0000004, 50, 60].map((x) => ({
    pressureMmHg: x,
    pp0: x / 760,
    uptake: x === 30 ? 1 : (100 * x) / (x + 10),
  }));
  const spec = {
    minPressureMmHg: 10,
    maxPressureMmHg: 50,
    isothermRangeMmHg: [15, 40] as [number, number],
    excludeAdsorptionPoints: [4],
  };
  const result = fitLangmuir(points, spec, 0.162);
  assert.deepEqual(result.selection.intersection, [15, 40]);
  assert.deepEqual(result.selection.selectedPoints, [3, 5]);
  assert.deepEqual(result.selection.actualPressureMmHg, [20, 40.0000004]);
  assert.deepEqual(
    result.selection.omitted.map((p) => p.reason),
    ['fit', 'isotherm', 'excluded', 'isotherm', 'fit'],
  );
  assert.ok(Math.abs(result.qm - 100) < 1e-8);
  assert.throws(() => fitLangmuir(points, { ...spec, isothermRangeMmHg: [51, 70] }, 0.162), /交集/);
  assert.throws(() => fitLangmuir(points, { ...spec, useReportPoints: true }, 0.162), /原选点/);
  for (const excludeAdsorptionPoints of [[8], [3, 3], [0]])
    assert.throws(() => fitLangmuir(points, { ...spec, excludeAdsorptionPoints }, 0.162), /点号/);
});

test('BJH query filters endpoints by pore width before computing a step', () => {
  const p = [0.994, 0.9, 0.8, 0.7, 0.6].map((pp0, i) => ({ pp0, uptake: 200 - 20 * i }));
  const fit = fitBjh(
    p,
    { branch: 'adsorption', rangeMode: 'query', maxDiameterNm: 30 },
    0.0015468,
    0.953,
  );
  assert.equal(fit.fitPointCount, 4);
  assert.equal(fit.distribution[0].highPP0, 0.9);
  assert.equal(fit.distribution.length, 3);
});

test('t-Plot reweights a nonlinear segment and divides external area by the correction factor', () => {
  const points = [10, 12, 20, 16, 18, 20].map((uptake, i) => ({
    pp0: 10 ** (0.034 - 13.99 / (3.5 + i * 0.25) ** 2),
    uptake,
  }));
  const fit = fitTPlot(points, { thickness: 'harkins-jura', areaCorrection: 0.5 }, 0.0015468, 300);
  assert.equal(fit.iterations, 2);
  assert.ok(Math.abs(fit.slope - 5.898525828138933) < 1e-10);
  assert.ok(Math.abs(fit.intercept + 7.902422927568043) < 1e-10);
  assert.ok(Math.abs(fit.correlation - 0.9469848545900811) < 1e-10);
  assert.ok(Math.abs(fit.interceptError - 3.2329346655049234) < 1e-10);
  assert.ok(Math.abs(fit.slopeError - 0.7189781183393714) < 1e-10);
  assert.ok(Math.abs(fit.externalAreaM2G - 182.4768) < 0.01);
  assert.equal(fit.microporeAreaM2G, 300 - fit.externalAreaM2G);
});

test('Langmuir uses the requested interval', () => {
  const points = [0.05, 0.08, 0.1, 0.12, 0.15, 0.18, 0.2, 0.24, 0.28].map((pp0) => {
    const pressureMmHg = pp0 * 760;
    return { pp0, pressureMmHg, uptake: (120 * 0.04 * pressureMmHg) / (1 + 0.04 * pressureMmHg) };
  });
  const fit = fitLangmuir(points, { minPP0: 0.08, maxPP0: 0.18 }, 0.162);
  assert.deepEqual(
    fit.fitRows.map((p) => p.pp0),
    [0.08, 0.1, 0.12, 0.15, 0.18],
  );
});

test('t-Plot uses the supplied thickness segment and pressure ceiling', () => {
  const points = [3.6, 3.8, 4, 4.2, 4.5, 4.7, 5, 5.2, 5.5, 5.8, 6, 6.5, 7].map((t) => ({
    pp0: 10 ** (0.034 - 13.99 / t ** 2),
    uptake: t < 4.5 ? 20 + t * t : 40 + 12 * t,
  }));
  const fit = fitTPlot(
    points,
    { thickness: 'harkins-jura', minThicknessA: 4.5, maxThicknessA: 7, maxPP0: 0.46 },
    0.0015468,
  );
  assert.ok(fit.fitRows.every((p) => p.pp0 <= 0.46 && p.x >= 4.5));
  assert.ok(Math.abs(fit.slope - 12) < 1e-9);
  assert.throws(
    () => fitTPlot(points, { thickness: 'harkins-jura', maxPP0: 0.02 }, 0.0015468),
    /有效横坐标/,
  );
});

test('Langmuir recovers monolayer capacity and absolute-pressure affinity', () => {
  const points = [0.05, 0.1, 0.15, 0.2, 0.25].map((pp0) => {
    const pressureMmHg = pp0 * 755;
    return { pp0, pressureMmHg, uptake: (200 * 0.04 * pressureMmHg) / (1 + 0.04 * pressureMmHg) };
  });
  const fit = fitLangmuir(points, {}, 0.162);
  assert.equal(fit.fitPointCount, 5);
  assert.ok(Math.abs(fit.qm - 200) < 1e-9);
  assert.ok(Math.abs(fit.bPerMmHg - 0.04) < 1e-12);
  assert.throws(
    () =>
      fitLangmuir(
        points.map(({ pp0, uptake }) => ({ pp0, uptake })),
        {},
        0.162,
      ),
    /绝对压力/,
  );
});
test('t-Plot uses only the selected thickness window and derives physical units', () => {
  const points = [0.01, 0.08, 0.1, 0.15, 0.2, 0.25, 0.29, 0.9].map((pp0) => ({
    pp0,
    uptake: 10 * filmAngstrom(pp0, 'harkins-jura') + 80,
  }));
  const range = { thickness: 'harkins-jura' as const, minThicknessA: 3.5, maxThicknessA: 5 };
  const r = fitTPlot(points, range, 0.0015468, 1000);
  assert.ok(r.fitRows.every((p) => p.x >= 3.5 && p.x <= 5));
  assert.ok(Math.abs(r.externalAreaM2G - 154.68) < 1e-8);
  assert.ok(Math.abs(r.microporeVolumeCm3G! - 0.123744) < 1e-10);
  assert.ok(Math.abs(r.microporeAreaM2G! - 845.32) < 1e-8);
  assert.throws(() => fitTPlot(points.slice(0, 2), range, 0.0015468), /有效横坐标/);
});
