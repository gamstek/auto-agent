import assert from 'node:assert/strict';
import test from 'node:test';
import { fitLangmuir, fitTPlot, filmAngstrom } from '../../corax/lib/report/solvers/linear-models';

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
  const r = fitTPlot(points, { thickness: 'harkins-jura' }, 0.0015468, 1000);
  assert.ok(r.fitRows.every((p) => p.x >= 3.5 && p.x <= 5));
  assert.ok(Math.abs(r.externalAreaM2G - 154.68) < 1e-8);
  assert.ok(Math.abs(r.microporeVolumeCm3G! - 0.123744) < 1e-10);
  assert.ok(Math.abs(r.microporeAreaM2G! - 845.32) < 1e-8);
  assert.throws(
    () => fitTPlot(points.slice(0, 2), { thickness: 'harkins-jura' }, 0.0015468),
    /有效横坐标/,
  );
});
