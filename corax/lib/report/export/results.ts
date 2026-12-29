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
import { bjhTable, presentedBands } from './pore-tables';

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
    if (r.model === 'HK') {
      const { distribution, properties, instrumentMedianAngstrom: _raw, ...summary } = r;
      return {
        ...summary,
        ...(distribution.length <= 50 && {
          pointDetails: distribution.filter((p) => !r.bSmoothDifferentials || p.differential >= 0),
        }),
        densityConversionFactor: properties.densityConversionFactor,
        maxPP0: distribution.at(-1)!.pp0,
      };
    }
    if (r.model === 'DR' || r.model === 'DA') {
      const { fitRows, properties, ...summary } = r;
      return {
        ...summary,
        densityConversionFactor: properties.densityConversionFactor,
        selectedWindow: fittedPressureRange(fitRows),
      };
    }
    if (r.model === 'NLDFT')
      return {
        model: r.model,
        modelId: r.kernel.modelId,
        geometry: r.kernel.geometryCode,
        geometryTransitions: r.kernel.geometryTransitions,
        areaConvention: r.pointSelection === 'opt' ? r.kernel.areaConvention : null,
        referenceScope: r.pointSelection === 'opt' ? r.kernel.referenceScope : null,
        repeatedWidthAngstrom: r.kernel.repeatedWidthAngstrom,
        kernelWidthRangeAngstrom: r.kernel.poreWidthRangeAngstrom,
        diagnostics: r.diagnostics,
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
        poreBands: presentedBands(r),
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
        selection: r.selection,
        actualPressureMmHg: r.selection?.actualPressureMmHg ?? [
          Math.min(...r.fitRows.map((p) => p.x)),
          Math.max(...r.fitRows.map((p) => p.x)),
        ],
        slope: r.slope,
        slopeError: r.slopeError,
        intercept: r.intercept,
        interceptError: r.interceptError,
        correlation: r.correlation,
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
        actualPressureRange: r.actualPressureRange,
        actualThicknessRangeAngstrom: [r.minThicknessA, r.maxThicknessA],
        branchOverlapCount: r.branchGaps.length,
        maxAbsBranchGapCm3StpG: r.branchGaps.length
          ? Math.max(...r.branchGaps.map((g) => Math.abs(g.desorptionMinusAdsorption)))
          : null,
        fourPointWindowCount: r.fourPointWindows.length,
        fourPointWindows: r.fourPointWindows.length <= 24 ? r.fourPointWindows : undefined,
        correlation: r.correlation,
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
          selectionDescription: r.parameters.useReportPoints
            ? `沿用原报告选点（${r.fitPointCount} 点，P/P₀ ${r.parameters.minPP0}–${r.parameters.maxPP0}）`
            : r.betsiEnabled
              ? 'BETSI 自动选点'
              : '按相对压力区间选点',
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
          ...(r.distribution.length <= 20 ? { binTable: bjhTable(r.distribution) } : {}),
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
