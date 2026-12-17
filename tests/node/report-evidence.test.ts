import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { betEvidence } from '../../corax/lib/report/evidence';
import { isothermFeatures } from '../../corax/lib/report/isotherm-features';
import { compareTrials, loadTrial } from '../../corax/lib/report/trials';
import { parseReportPages } from '../../corax/lib/report/sources/pdf';

test('absolute and saturation pressures use their own printed units', () => {
  const parse = (unit: string) =>
    parseReportPages([
      {
        page: 1,
        lines: [
          'SiCOPE 等温线表格报告',
          `相对压力 绝对压力 (${unit}) 吸附量 (cm³/g STP) 耗时 饱和压力 (mmHg)`,
          '0.1 10.1325 5 00:01 760',
        ],
      },
    ]);
  assert.ok(Math.abs(parse('kPa').points[0].pressureMmHg! - 76) < 1e-9);
  assert.match(parse('kPa').printed.tables[0].headers[1], /kPa/);
  assert.equal(parse('未知').points[0].pressureMmHg, undefined);
  assert.equal(parse('未知').points[0].saturationMmHg, 760);
});

test('pressure samples distinguish interpolation, reversals and conflicting peak values', () => {
  const p = (pp0: number, uptake: number) => ({ pp0, uptake });
  const ads = [p(0.01, 1), p(0.15, 15), p(0.3, 30), p(0.18, 18), p(0.3, 31)];
  const des = [p(0.5, 20), p(0.46, 16), p(0.42, 8), p(0.41, 0)];
  const f = isothermFeatures(ads, des, 'mmol/g', 'N2', 77.35);
  const [exact, estimate, ambiguous, uncovered] = f.pressureSamples;
  assert.equal(exact.status, 'measured');
  assert.equal(f.fractionReference, null);
  assert.equal(estimate.fraction, null);
  assert.equal(estimate.status, 'linear-estimate');
  assert.ok(Math.abs(estimate.uptake! - 10) < 1e-10);
  assert.equal(ambiguous.status, 'ambiguous');
  assert.equal(uncovered.status, 'uncovered');
  assert.equal(f.cavitationScreen.intervals, 2);
  assert.equal(f.cavitationScreen.steepest?.uptakeLoss, 8);
  assert.equal(isothermFeatures(ads, des, 'mmol/g', 'Ar', 87).cavitationScreen.intervals, 0);
});

test('BET evidence identifies the actual decreasing pair without a report verdict', () => {
  const p = [0.04, 0.08, 0.12, 0.16, 0.2].map((pp0, i) => ({
    pp0,
    uptake: [20, 30, 40, 41, 50][i],
  }));
  const evidence = betEvidence(p, p, [3, 4]);
  assert.equal(evidence.consecutive, true);
  assert.equal(betEvidence(p, [], [3, 4]).consecutive, null);
  assert.equal(betEvidence(p, p, [3, 4], false).consecutive, null);
  assert.equal(betEvidence([p[0], p[2]], p, [3, 4]).consecutive, false);
  assert.deepEqual(evidence.pages, [3, 4]);
  assert.ok('decreases' in evidence);
  assert.equal(evidence.decreases?.[0].from, 0.12);
  assert.ok(evidence.decreases![0].delta < 0);
  assert.ok(!('status' in evidence));
  assert.ok(!('questions' in evidence));
});

test('rank-free trial receipts isolate an explicit selection and reject stale or modified evidence', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gas-trials-'));
  const previous = process.env.AUTO_AGENT_PROJECT_ROOT;
  process.env.AUTO_AGENT_PROJECT_ROOT = resolve('corax');
  try {
    const pts = [0.02, 0.04, 0.06, 0.08, 0.1, 0.12, 0.14, 0.16, 0.18].map((pp0) => ({
      pp0,
      pressureMmHg: pp0 * 760,
      uptake: (100 * 0.04 * pp0 * 760) / (1 + 0.04 * pp0 * 760),
    }));
    const source = {
      kind: 'SAM' as const,
      sha256: 'fixture',
      isotherm: {
        gas: 'N2',
        temperatureK: 77.3,
        uptakeUnit: 'cm3(STP)/g' as const,
        branches: { adsorption: pts, desorption: [] },
      },
    };
    const receipt = JSON.parse(
      await compareTrials(
        dir,
        [
          { id: 'A', calculations: { langmuir: { minPP0: 0.02, maxPP0: 0.1 } } },
          { id: 'B', calculations: { langmuir: { minPP0: 0.1, maxPP0: 0.18 } } },
        ],
        source,
      ),
    );
    assert.deepEqual(
      receipt.candidates.map((r: { id: string }) => r.id),
      ['A', 'B'],
    );
    const b = receipt.candidates[1];
    const failed = JSON.parse(
      await compareTrials(
        dir,
        [{ id: 'empty', calculations: { langmuir: { minPP0: 0.8, maxPP0: 0.9 } } }],
        source,
      ),
    ).candidates[0];
    assert.equal(failed.trialRef, undefined);
    assert.match(failed.comparison[0].error, /有效横坐标/);
    const [fit] = await loadTrial(dir, b.trialRef, source);
    assert.ok(fit.model === 'Langmuir' && fit.error === undefined && fit.fitRows[0].pp0 === 0.1);
    await assert.rejects(loadTrial(dir, b.trialRef, { ...source, sha256: 'different' }), /不一致/);
    const previous = JSON.stringify({ schema: 3, results: [fit] });
    const oldRef = createHash('sha256').update(previous).digest('hex');
    await writeFile(join(dir, 'workspace', 'reports', 'trials', `${oldRef}.json`), previous);
    await assert.rejects(loadTrial(dir, oldRef, source), /算法版本已变化/);
    await writeFile(b.resultsPath, '{}');
    await assert.rejects(loadTrial(dir, b.trialRef, source), /变化/);
  } finally {
    if (previous === undefined) delete process.env.AUTO_AGENT_PROJECT_ROOT;
    else process.env.AUTO_AGENT_PROJECT_ROOT = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
