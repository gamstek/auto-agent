import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { calculateIsotherm } from '../../corax/lib/report/calculate';
import test from 'node:test';
import { loadModelCatalog } from '../../corax/lib/report/sicope/resources';
import {
  referenceModelIds,
  modelIds,
  loadModel,
  validateExtension,
  modelDirectory,
  verifyNldftAssets,
} from '../../corax/lib/report/sicope/models';
import { parseKernel } from '../../corax/lib/report/sicope/kernel';

const root = resolve('corax');
test('a missing ADS profile only blocks dependent methods in mixed requests', async () => {
  const adsorption = [0.001, 0.01, 0.04, 0.09, 0.15, 0.18, 0.3, 0.45, 0.6, 0.85, 0.95].map(
    (pp0, i) => ({ pp0, uptake: 10 + i }),
  );
  for (const [gas, temperatureK, modelId] of [
    ['N2', 87, 'model007'],
    ['H2', 77, 'model401'],
  ] as const) {
    const [bet, dft] = await calculateIsotherm(
      { gas, temperatureK, uptakeUnit: 'cm3(STP)/g', branches: { adsorption, desorption: [] } },
      { bet: {}, nldft: [{ modelId, lambda: 10 }] },
      undefined,
      root,
    );
    assert.match(bet.error!, /ADS/);
    assert.ok(dft.model === 'NLDFT' && dft.error === undefined && dft.converged);
  }
});
test('directory invalidates stale entries, isolates a broken kernel and deploy verification fails', async (t) => {
  const tmp = await mkdtemp(resolve(tmpdir(), 'nldft-catalog-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  for (const folder of ['g12', 'nldft'])
    await mkdir(resolve(tmp, 'assets', folder), { recursive: true });
  for (const file of ['g12/RepCalcModel.xml', 'nldft/model301.mod', 'nldft/model302.mod'])
    await copyFile(resolve(root, 'assets', file), resolve(tmp, 'assets', file));
  const query = () => modelDirectory(tmp, undefined, { gas: 'O2', temperatureK: 77 });
  assert.equal((await query()).entries.length, 2);
  assert.deepEqual(
    (await modelDirectory(tmp, undefined, { gas: 'O2', geometry: 1 })).entries.map(
      (k) => k.modelId,
    ),
    ['model302'],
  );
  await writeFile(resolve(tmp, 'assets/nldft/model301.mod'), 'bad');
  const found = await query();
  assert.deepEqual(
    found.entries.map((k) => k.modelId),
    ['model302'],
  );
  assert.equal(found.unavailable[0].modelId, 'model301');
  await assert.rejects(verifyNldftAssets(tmp));
});
test('extension IDs match the pinned catalog without overriding bundled kernels', async () => {
  const { entries } = await loadModelCatalog(root);
  assert.equal(referenceModelIds.length, 15);
  assert.deepEqual(
    [...entries.keys()].filter((id) => !modelIds.some((model) => model === id)).sort(),
    ['model016', 'model019', 'model112'],
  );
  const kernel = await loadModel('model004', root);
  assert.throws(
    () =>
      validateExtension(
        { ...kernel.configuration, label: 'N2 (77K), Carbon Cylinder, DFT' },
        kernel,
      ),
    /描述不一致/,
  );
});

test('oxygen cylinders and identical repeated CO2 response columns are handled explicitly', () => {
  const fixture = (label: string, repeat: number) =>
    Uint8Array.from(
      Buffer.from(
        [
          label,
          '3,4,4,6',
          '2,0,0,0',
          '0.001,0.1,0.1,0.2',
          '0.9,0,0,0',
          '0,1,1,1',
          '0,1,1,3',
          `0,2,${repeat},4`,
        ].join('\n'),
      ).reverse(),
      (b) => b ^ 71,
    );
  const co2 = 'CO2(273K), Carbon Slit Pores, 10 atm, NLDFT';
  const sample = fixture(co2, 2);
  assert.throws(() => parseKernel(sample));
  assert.throws(() => parseKernel(fixture(co2, 3), 'model201'));
  assert.deepEqual(parseKernel(sample, 'model201').widths, [4, 4, 6]);
  const oxygen = Buffer.from(
    'O2 (77K), Cylinder\n2,4,6\n2,0,0\n0.001,0.1,0.2\n0.9,0,0\n0,1,1\n0,1,3\n0,2,4',
  );
  const cylinder = parseKernel(Uint8Array.from(oxygen.reverse(), (b) => b ^ 71));
  assert.equal(cylinder.gas, 'O2');
  assert.equal(cylinder.geometry, 'Cylinder');
});
