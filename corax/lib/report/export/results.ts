import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Isotherm } from '../isotherm';
export type ResultSource = {
  sample?: string;
  sha256: string;
  isotherm: Isotherm;
  kind?: 'SAM' | 'PDF' | 'XLSX' | 'isotherm';
  locator?: unknown;
};
import type { calculateIsotherm } from '../calculate';
import { fittedPressureRange, fitUptakeUnit } from '../isotherm';

export function summarizeSamResults(
  source: ResultSource,
  results: Awaited<ReturnType<typeof calculateIsotherm>>,
) {
  const { branches } = source.isotherm;
  return results.map((r) => {
    if (r.error !== undefined)
      return {
        model: r.model,
        modelId: 'modelId' in r ? r.modelId : undefined,
        branch: r.branch,
        error: r.error,
      };
    if (r.model === 'NLDFT')
      return {
        model: r.model,
        modelId: r.kernel.modelId,
        branch: r.branch,
        sourcePointCount: branches[r.branch].length,
        fitPointCount: r.fitPointCount,
        pressureRange: fittedPressureRange(r.fit),
        rmseUnit: fitUptakeUnit,
        pointSelection: r.pointSelection,
        regularizationSelection: r.selection,
        lambda: r.lambda,
        ...('externalSurfaceCoefficient' in r
          ? { externalSurfaceCoefficient: r.externalSurfaceCoefficient }
          : {}),
        ...('scan' in r
          ? {
              scan: r.scan,
              logLambda: r.logLambda,
              gridStart: r.gridStart,
              gridMinWidthAngstrom: r.gridMinWidthAngstrom,
              totalAreaM2G: r.totalAreaM2G,
            }
          : {}),
        rmse: r.rmse,
        converged: r.converged,
        totalPoreVolumeCm3G: r.totalPoreVolumeCm3G,
        poreBands: r.poreBands,
      };
    if (r.model === 'Langmuir')
      return {
        model: r.model,
        branch: r.branch,
        fitPointCount: r.fitPointCount,
        areaM2G: r.areaM2G,
        windowUnit: r.windowUnit,
        areaErrorM2G: r.areaErrorM2G,
        selectedWindow: r.selectedWindow,
        qm: r.qm,
        bPerMmHg: r.bPerMmHg,
        rSquared: r.rSquared,
        warnings: r.warnings,
      };
    if (r.model === 't-Plot')
      return {
        model: r.model,
        branch: r.branch,
        fitPointCount: r.fitPointCount,
        thickness: r.thickness,
        areaCorrection: r.areaCorrection,
        converged: r.converged,
        selectedWindow: r.selectedWindow,
        externalAreaM2G: r.externalAreaM2G,
        microporeVolumeCm3G: r.microporeVolumeCm3G,
        microporeAreaM2G: r.microporeAreaM2G,
        rSquared: r.rSquared,
        warnings: r.warnings,
      };
    return r.model === 'BET'
      ? {
          model: r.model,
          branch: r.branch,
          status: r.status,
          fitPointCount: r.fitPointCount,
          areaM2G: r.areaM2G,
          areaErrorM2G: r.areaErrorM2G,
          c: r.c,
          singlePoint: r.singlePoint,
          warnings: r.warnings,
          rSquared: r.rSquared,
        }
      : {
          model: r.model,
          branch: r.branch,
          fitPointCount: r.fitPointCount,
          totalPoreVolumeCm3G: r.totalPoreVolumeCm3G,
          totalAreaM2G: r.totalAreaM2G,
          rangeMode: r.parameters.rangeMode,
        };
  });
}

export async function saveSamResults(
  dataDir: string,
  source: ResultSource,
  results: Awaited<ReturnType<typeof calculateIsotherm>>,
  comparison = summarizeSamResults(source, results),
) {
  const { gas, temperatureK, uptakeUnit: sourceUptakeUnit } = source.isotherm;
  const dir = join(dataDir, 'workspace', 'reports');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `analysis-${randomUUID()}.json`);
  await writeFile(
    path,
    JSON.stringify({
      schemaVersion: 2,
      ...(source.kind === undefined || source.kind === 'SAM' ? { samSha256: source.sha256 } : {}),
      sourceSha256: source.sha256,
      sourceKind: source.kind ?? 'SAM',
      locator: source.locator,
      sample: source.sample,
      gas,
      temperatureK,
      sourceUptakeUnit,
      fitUptakeUnit,
      comparison,
      results,
    }),
    { flag: 'wx' },
  );
  return { path, comparison };
}
