import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { loadModel, modelIds, type ModelId } from '../../corax/lib/report/sicope/models';
import { fitBjh } from '../../corax/lib/report/solvers/bjh';
import { fitNldft } from '../../corax/lib/report/solvers/nldft';

// Captured from the standalone G12 C++ routines + SVD/NNLS DLLs. See docs/report.md.
// These are numerical probes, not recommendations for material or pressure selection.
type Reference = [curveLogLambda: number, rmse: number, volume: number, area: number];
const native: Record<ModelId, [points: number, bins: number, gas: Reference, kernel: Reference]> = {
  model001: [
    156,
    119,
    [-2.5, 14.419155308360542, 0.46799964333861305, 292.77935765051495],
    [-2.5, 14.422103579104038, 0.4680061280957854, 292.90382246422],
  ],
  model002: [
    150,
    76,
    [-2.5, 9.769897081205936, 0.45778226326223836, 256.4347949887866],
    [-2.5, 9.769308407669433, 0.45779224836016585, 256.4714475088569],
  ],
  model003: [
    158,
    110,
    [-2.5, 10.405328026235432, 0.4634340961591342, 299.2482245218355],
    [-1.5, 10.406005430463694, 0.46345845256198587, 299.27968485912044],
  ],
  model004: [
    168,
    128,
    [-2.5, 15.70675757573577, 0.46074505792459863, 378.41535959496935],
    [-2, 15.683877281578335, 0.4607450693781822, 377.287278985769],
  ],
  model102: [
    150,
    77,
    [-1.5, 5.357551307660325, 0.38402414432047094, 247.47408706554768],
    [-2, 5.3424055129337455, 0.3840132698339365, 247.28089267012203],
  ],
  model202: [
    276,
    60,
    [-2.5, 0.38267948756738707, 0.05610072250870025, 195.93783902193348],
    [-2.5, 0.5789932307043294, 0.05655144728602471, 193.74382221564363],
  ],
  modelQ001: [
    260,
    94,
    [-2.5, 14.56234520788153, 0.45817882130317344, 275.39690670510424],
    [-2.5, 14.571382906398743, 0.4581191428275427, 275.69689786213826],
  ],
  modelQ002: [
    448,
    97,
    [-2.5, 7.566496757283842, 0.47012590302825313, 343.8940111929523],
    [-2.5, 7.560945114396561, 0.47015759661562556, 343.86697666863716],
  ],
  modelQ003: [
    448,
    114,
    [-2.5, 10.40479898273302, 0.473752259478262, 402.0536787931331],
    [-2.5, 10.365858581805183, 0.4737977672466666, 400.6700084916689],
  ],
  modelQ004: [
    531,
    125,
    [Math.log10(0.2), 8.924339889761178, 0.47101178495097445, 385.9965500317938],
    [-2, 8.876130697210197, 0.4710130436000156, 385.28399642698065],
  ],
  modelQ005: [
    531,
    117,
    [-2.5, 10.386503965780914, 0.4655065191282253, 274.86001346908716],
    [-2.5, 10.380850289106688, 0.4656175428792384, 274.9631222065823],
  ],
  modelQ006: [
    531,
    125,
    [-2.5, 8.824019800951108, 0.46464433930096305, 381.4767001254163],
    [-2.5, 8.781533410488704, 0.4646698249182736, 380.8620000485414],
  ],
  modelQ007: [
    531,
    117,
    [-2.5, 10.40400227984707, 0.4719238900305622, 407.56637280193917],
    [-2.5, 10.400792591174515, 0.471992932905921, 407.5434527295492],
  ],
  modelQ101: [
    530,
    102,
    [-2.5, 3.9214965146887404, 0.39270018287147934, 336.0764376197434],
    [-2.5, 3.9194041304865026, 0.3927097455441031, 336.0302013671082],
  ],
  modelQ102: [
    530,
    116,
    [-2.5, 7.577122470415446, 0.4002191814629534, 402.36787551258374],
    [-2.5, 7.572654555149476, 0.40027795396213334, 402.21731959284597],
  ],
};

function close(actual: number, expected: number, tolerance: number) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} vs native ${expected} (absolute tolerance ${tolerance})`,
  );
}

const points = Array.from({ length: 79 }, (_, i) => {
  const pp0 = 10 ** (-6 + (6 * i) / 80);
  return { pp0, uptake: 200 * Math.sqrt(pp0) + 25 * Math.log1p(pp0 * 50) };
});
points.push({ pp0: 0.99, uptake: 320 });

for (const id of modelIds) {
  for (const gridStart of ['gas', 'kernel'] as const) {
    test(`G12 single-isotherm parity: ${id}, ${gridStart} grid`, async () => {
      const [count, bins, gas, kernel] = native[id];
      const [corner, rmse, volume, area] = gridStart === 'gas' ? gas : kernel;
      const result = await fitNldft(await loadModel(id, resolve('corax')), points, {
        pointSelection: 'opt',
        gridStart,
      });
      assert.ok('scan' in result && result.scan && result.converged);
      assert.equal(result.fit.length, count);
      assert.equal(result.distribution.length, bins);
      assert.equal(result.scan.curveLogLambda, corner);
      const logLambda = id === 'model202' ? (gridStart === 'gas' ? 2 : 2.5) : 3;
      assert.equal(result.scan.leastSquaresLogLambda, logLambda);
      assert.equal(result.lambda, 10 ** logLambda);
      close(result.rmse, rmse, 1e-8);
      close(result.totalPoreVolumeCm3G, volume, 2e-9);
      close(result.totalAreaM2G, area, 1e-7);
      assert.ok(result.distribution.every((b) => b.poreVolumeCm3G >= 0));
      close(
        result.distribution.reduce((s, b) => s + b.poreVolumeCm3G, 0),
        volume,
        2e-9,
      );
    });
  }
}

for (const [thickness, volume, area] of [
  ['type-1', 0.5440733979591331, 429.95731607205096],
  ['halsey', 0.532294693584485, 445.28548592087964],
  ['harkins-jura', 0.48848040004112164, 401.37610567537035],
  ['broekhoff-de-boer', 0.4963162379840218, 407.7200390481273],
  ['carbon-black-stsa', 0.48386363170041974, 399.90259975533195],
] as const) {
  test(`G12 BJH KJS with open-ended fraction: ${thickness}`, () => {
    const rows = [0.99, 0.98, 0.95, 0.9, 0.82, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.13].map(
      (pp0, i) => ({ pp0, uptake: 400 - 20 * i }),
    );
    const fit = fitBjh(
      rows,
      { branch: 'adsorption', rangeMode: 'query', correction: 'kjs', fraction: 0.25, thickness },
      0.0015468,
      0.953,
    );
    assert.equal(fit.distribution.length, 11);
    close(fit.totalPoreVolumeCm3G, volume, 1e-11);
    close(fit.totalAreaM2G, area, 1e-9);
  });
}
