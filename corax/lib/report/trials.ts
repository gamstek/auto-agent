import { createHash } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { calculateIsotherm } from './calculate';
import { commonGrid } from './solvers/dft-diagnostics';
import { summarizeSamResults, type ResultSource } from './export/results';
import type { CalculationOptions } from './contracts';

const hash = (x: string) => createHash('sha256').update(x).digest('hex');
const calculationVersion = 'adsorption-6';
type Results = Awaited<ReturnType<typeof calculateIsotherm>>;
const identity = (s: ResultSource) =>
  hash(JSON.stringify([s.kind, s.sha256, s.locator, s.isotherm]));

export async function compareTrials(
  dir: string,
  trials: { id: string; calculations: CalculationOptions }[],
  source: ResultSource,
  signal?: AbortSignal,
) {
  const folder = join(dir, 'workspace', 'reports', 'trials');
  await mkdir(folder, { recursive: true });
  const candidates = [];
  const curves: Parameters<typeof commonGrid>[1] = [];
  for (const trial of trials) {
    signal?.throwIfAborted();
    try {
      const results = await calculateIsotherm(source.isotherm, trial.calculations, signal);
      signal?.throwIfAborted();
      const payload = JSON.stringify({
        schema: 4,
        calculationVersion,
        source: identity(source),
        ...trial,
        results,
      });
      const comparison = summarizeSamResults(source, results);
      if (!results.some((r) => r.error === undefined)) {
        candidates.push({ ...trial, comparison, error: '此候选没有已完成的计算。' });
        continue;
      }
      const ref = hash(payload);
      const path = join(folder, `${ref}.json`);
      try {
        await writeFile(path, payload, { flag: 'wx' });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      }
      for (const result of results)
        if (result.model === 'NLDFT' && result.error === undefined)
          curves.push({ id: trial.id, result });
      candidates.push({
        id: trial.id,
        calculations: trial.calculations,
        comparison,
        trialRef: ref,
        resultsPath: path,
      });
    } catch (e) {
      signal?.throwIfAborted();
      candidates.push({ id: trial.id, error: (e as Error).message });
    }
  }
  return JSON.stringify({
    sourceSha256: source.sha256,
    candidates,
    commonPressureComparison: commonGrid(source.isotherm, curves),
  });
}
export async function loadTrial(
  dir: string,
  ref: string,
  source: ResultSource,
  signal?: AbortSignal,
): Promise<Results> {
  if (!/^[a-f0-9]{64}$/.test(ref)) throw new Error('试算标识无效。');
  const bytes = await readFile(join(dir, 'workspace', 'reports', 'trials', `${ref}.json`), {
    encoding: 'utf8',
    signal,
  });
  if (hash(bytes) !== ref) throw new Error('试算文件发生变化，请核对来源。');
  const saved = JSON.parse(bytes);
  if (saved.schema !== 4 || saved.calculationVersion !== calculationVersion)
    throw new Error('试算算法版本已变化，请重新试算。');
  if (saved.source !== identity(source) || !Array.isArray(saved.results))
    throw new Error('试算与当前源文件、分支或单位不一致。');
  if (!saved.results.some((r: Results[number]) => r.error === undefined))
    throw new Error('此试算没有已完成的计算。');
  return saved.results;
}
