import { exportExcel } from './export/excel';
import { basename } from 'node:path';
import { matchHkAdsorbent } from './solvers/hk';
import type { CalculationOptions } from './contracts';
import { reportLabel } from './display';
import { resolveCitations } from './citations';
import { calculateIsotherm } from './index';
import type { ReportRequest } from './input';
import { betEvidence } from './evidence';
import { compareTrials, loadTrial } from './trials';
import { isothermFeatures } from './isotherm-features';
import { stpVolumePerMmol } from './isotherm';
import { plotIsotherm } from './export/isotherm-plot';
import { loadModel, modelDirectory, modelInfo } from './sicope/models';
import { confirmBranchSplit, readReport } from './sources/pdf';
import { loadAdsCatalog, normalizeGas } from './sicope/resources';
import { getRuntimeConfig } from '../config';
import { planSupplement } from './supplement';
import { exportSupplementPdf, tryPdfExport } from './export/pdf';
import { saveSamResults, summarizeSamResults } from './export/results';
import { fitUptakeUnit } from './isotherm';
import { readExcelIsotherm } from './sources/excel';
import { createHash } from 'node:crypto';

async function resultReceipt(
  source: Parameters<typeof saveSamResults>[1],
  results: Parameters<typeof saveSamResults>[2],
  signal?: AbortSignal,
  persist = true,
) {
  const comparison = results.length ? summarizeSamResults(source, results) : undefined;
  const exportErrors: Record<string, string> = {};
  let resultsPath: string | undefined;
  if (comparison && persist) {
    signal?.throwIfAborted();
    try {
      resultsPath = (await saveSamResults(getRuntimeConfig().dataDir, source, results, comparison))
        .path;
    } catch (e) {
      signal?.throwIfAborted();
      exportErrors.json = e instanceof Error ? e.message : '无法保存完整结果';
    }
  }
  return {
    comparison,
    resultsPath,
    exportErrors,
    artifacts: resultsPath
      ? [{ path: resultsPath, kind: 'file', label: '模型对比与完整结果.json' }]
      : [],
  };
}

function deliveryReceipt(
  details: Awaited<ReturnType<typeof resultReceipt>>,
  pdf: string | undefined,
  pdfError: string | undefined,
  book: Awaited<ReturnType<typeof exportExcel>> | undefined,
) {
  return {
    ...details,
    reportPdf: pdf,
    reportExcel: book?.reportExcel,
    exportErrors: {
      ...details.exportErrors,
      ...(pdfError && { pdf: pdfError }),
      ...(book?.excelExportError && { xlsx: book.excelExportError }),
    },
    artifacts: [
      ...(book?.reportExcel
        ? [{ path: book.reportExcel, kind: 'file', label: basename(book.reportExcel) }]
        : []),
      ...(pdf ? [{ path: pdf, kind: 'file', label: basename(pdf) }] : []),
      ...details.artifacts,
    ],
  };
}
export async function runReport(request: ReportRequest, abortSignal?: AbortSignal) {
  if ('source' in request && !['pdf', 'xlsx', 'isotherm'].includes(request.source.type))
    throw new Error('报告工具不读取 SAM。请提供原始 PDF 或含等温线的 Excel 报告。');
  switch (request.action) {
    case 'cite': {
      const citations = await resolveCitations(request.recommendations);
      return JSON.stringify({
        citations,
        artifacts: [],
      });
    }
    case 'list_ads':
      return JSON.stringify(await loadAdsCatalog());
    case 'inspect_model':
      return JSON.stringify(modelInfo(await loadModel(request.modelId)));
    case 'list_models': {
      const { entries, unavailable } = await modelDirectory(undefined, abortSignal, {
        ...request,
        gas: request.gas && normalizeGas(request.gas),
      });
      return JSON.stringify([
        ...entries.map(
          ({
            modelId,
            label,
            gas,
            temperatureK,
            branch,
            geometryCode,
            poreWidthRangeAngstrom,
            pressureRange,
            areaConvention,
          }) => ({
            modelId,
            label,
            gas,
            temperatureK,
            branch,
            geometryCode,
            poreWidthRangeAngstrom,
            pressureRange,
            ...(areaConvention !== 'kernel' && { areaConvention }),
          }),
        ),
        ...unavailable.map((item) => ({ ...item, available: false })),
      ]);
    }
    case 'get_points': {
      const {
        sample: { sam: _sam, ...sample },
        points: isothermPoints,
        hkPoints,
        branchSource,
        unverifiedUnitPages,
        sha256,
      } = await readReport(request.source.path, abortSignal);
      const end = request.offset + request.limit;
      const points = request.series === 'hk' ? hkPoints : isothermPoints;
      return JSON.stringify({
        sample,
        reportSha256: sha256,
        branchSource,
        unverifiedUnitPages,
        total: points.length,
        nextOffset: end < points.length ? end : null,
        points: points.slice(request.offset, end),
      });
    }
    case 'analyze':
      if (request.source.type === 'isotherm') {
        const { data } = request.source;
        return JSON.stringify({
          gas: data.gas,
          temperatureK: data.temperatureK,
          ...(await resultReceipt(
            {
              isotherm: data,
              sha256: createHash('sha256').update(JSON.stringify(data)).digest('hex'),
              kind: 'isotherm',
            },
            await calculateIsotherm(data, request.calculations, abortSignal),
            abortSignal,
          )),
        });
      }
      break;
    case 'inspect':
    case 'evidence':
    case 'compare':
    case 'plot':
    case 'export':
    case 'supplement':
      break;
    default:
      return request satisfies never;
  }
  const input = {
    ...request,
    output: 'output' in request ? request.output : undefined,
    calculations: 'calculations' in request ? request.calculations : undefined,
  };
  const citations = input.output?.recommendations
    ? await resolveCitations(input.output.recommendations)
    : undefined;
  if (input.source.type === 'xlsx') {
    const kind = 'XLSX' as const;
    const source = await readExcelIsotherm(input.source, abortSignal);
    const { locator } = source;
    if (locator.origin === 'SAM') throw new Error('此点表来自 SAM。请提供原始 PDF 或 Excel 报告。');
    if (input.action === 'evidence')
      return JSON.stringify({
        sourceSha256: source.sha256,
        sample: source.sample,
        locator,
        gas: source.isotherm.gas,
        temperatureK: source.isotherm.temperatureK,
        counts: {
          adsorption: source.measuredBranches.adsorption.length,
          desorption: source.measuredBranches.desorption.length,
        },
        features: isothermFeatures(
          source.isotherm.branches.adsorption,
          source.isotherm.branches.desorption,
          source.isotherm.uptakeUnit,
          source.isotherm.gas,
          source.isotherm.temperatureK,
        ),
        artifacts: [],
      });
    if (input.action === 'plot') {
      if (locator?.unverifiedUnitPages.length)
        throw new Error('原始等温线单位未确认，不能绘图判型。');
      return plotIsotherm(
        getRuntimeConfig().dataDir,
        {
          sample: source.sample,
          sha256: source.sha256,
          branches: source.measuredBranches,
          unit: source.isotherm.uptakeUnit,
        },
        abortSignal,
      );
    }
    if (
      (input.calculations ||
        input.action === 'compare' ||
        (input.action === 'export' && input.trialRef)) &&
      locator?.unverifiedUnitPages.length
    )
      throw new Error(
        `原文件第 ${locator.unverifiedUnitPages.join('、')} 页的等温线吸附量单位缺失或不受支持，不能复算。`,
      );
    const { branches, ...conditions } = source.isotherm;
    if (input.action === 'compare')
      return compareTrials(
        getRuntimeConfig().dataDir,
        input.trials,
        { ...source, kind, locator },
        abortSignal,
      );
    const results =
      input.action === 'export' && input.trialRef
        ? await loadTrial(
            getRuntimeConfig().dataDir,
            input.trialRef,
            { ...source, kind, locator },
            abortSignal,
          )
        : input.calculations
          ? await calculateIsotherm(source.isotherm, input.calculations, abortSignal)
          : [];
    abortSignal?.throwIfAborted();
    const dataDir = getRuntimeConfig().dataDir;
    if (input.action === 'export' && results.length && results.every((r) => r.error !== undefined))
      throw new Error(results.map((r) => r.error).join('；'));
    const details = await resultReceipt(
      { ...source, kind, locator },
      results,
      abortSignal,
      !(input.action === 'export' && input.trialRef),
    );
    const { pdf, exportError } = input.output?.formats.includes('pdf')
      ? await tryPdfExport(
          () =>
            exportSupplementPdf(
              dataDir,
              {
                sample: {
                  name: source.sample,
                  ...source.sampleMetadata,
                  gas: conditions.gas,
                  temperatureK: conditions.temperatureK,
                },
                branches: source.measuredBranches,
                measuredRows: [
                  ...source.measuredBranches.adsorption,
                  ...source.measuredBranches.desorption,
                ],
                sha256: source.sha256,
                branchSource: 'Excel mapping',
                citations,
                sheetLocator: locator
                  ? `${locator.sheet} (${locator.firstRow}:${locator.lastRow}; ${locator.origin})`
                  : undefined,
                summaryMetrics: [],
                uptakeUnit: conditions.uptakeUnit,
              },
              results,
              abortSignal,
              undefined,
              input.output?.language,
              input.output?.pdfFitDetails,
            ),
          abortSignal,
        )
      : {};
    const workbook = input.output?.formats.includes('xlsx')
      ? await exportExcel(
          dataDir,
          {
            kind,
            gas: conditions.gas,
            citations,
            temperatureK: conditions.temperatureK,
            provenance: locator
              ? {
                  origin: locator.origin,
                  originalSha256: locator.originalSha256,
                  unverifiedUnitPages: locator.unverifiedUnitPages,
                  rejectedRows: locator.rejectedRows,
                }
              : undefined,
            sample: source.sample,
            sha256: source.sha256,
            unit: source.isotherm.uptakeUnit,
            points: source.rows,
          },
          results,
          abortSignal,
        )
      : undefined;
    return JSON.stringify({
      ...deliveryReceipt(details, pdf, exportError, workbook),
      sample: source.sample,
      sourceSha256: source.sha256,
      sourceKind: kind,
      citations,
      locator,
      ...conditions,
      sourceUptakeUnit: conditions.uptakeUnit,
      fitUptakeUnit,
      pointCount: source.rows.length,
      adsorptionCount: source.measuredBranches.adsorption.length,
      desorptionCount: source.measuredBranches.desorption.length,
      positivePressureCounts: {
        adsorption: branches.adsorption.length,
        desorption: branches.desorption.length,
      },
      zeroPressureRows:
        source.rows.length - branches.adsorption.length - branches.desorption.length,
    });
  }

  if (input.source.type !== 'pdf') throw new Error('需要 PDF 源文件。');
  const report = await readReport(input.source.path, abortSignal);
  const {
    sample: { sam: printedSam, ...sample },
    summaryMetrics,
    hkMetrics,
    hkPoints,
    points,
    branches,
    branchSource,
    rejectedRows,
    sha256,
    unverifiedUnitPages,
  } = report;
  const { expectedSamName, expectedPort, adsorptionPointCount } = input.source;
  if (
    expectedSamName &&
    printedSam?.split(/[\\/]/).at(-1)?.toLowerCase() !== expectedSamName.toLowerCase()
  )
    throw new Error('PDF 记录的 SAM 文件名与实验不符。');
  if (expectedPort !== undefined && sample.port !== String(expectedPort))
    throw new Error('PDF 记录的分析口与实验不符。');
  if (
    input.action !== 'supplement' &&
    unverifiedUnitPages.length &&
    (input.calculations ||
      input.action === 'compare' ||
      (input.action === 'export' && input.trialRef))
  ) {
    throw new Error(
      `第 ${unverifiedUnitPages.join('、')} 页的等温线吸附量单位缺失或不受支持，不能复算。`,
    );
  }
  if (adsorptionPointCount !== undefined) {
    confirmBranchSplit(report, adsorptionPointCount);
  }
  const selectionCounts = Object.fromEntries(
    (['bet', 'langmuir', 'tplot'] as const).map((method) => [
      method,
      branches.adsorption.filter((p) => p.reportUse?.[method] !== undefined).length,
    ]),
  );
  const dispersion = new Set(
    report.hkSettings.flatMap(({ text }) => {
      const m = /样品(?:色散|分散)常数\s*[：:]\s*([\d.eE+-]+)/.exec(text);
      return m ? [Number(m[1])] : [];
    }),
  );
  const diameters = new Set(
    hkMetrics.filter((m) => m.label === '样品原子直径' && m.unit === 'Å').map((m) => m.value),
  );
  const matched =
    dispersion.size === 1 && diameters.size === 1 && sample.gas && sample.temperatureK
      ? matchHkAdsorbent(sample.gas, sample.temperatureK, [...dispersion][0], [...diameters][0])
      : undefined;
  const smoothed =
    hkPoints.length && hkPoints.every((p) => p.smoothed === hkPoints[0].smoothed)
      ? hkPoints[0].smoothed
      : undefined;
  const hkDefaults = {
    ...(matched !== undefined && { currentAdsorbent: matched }),
    ...(smoothed !== undefined && { bSmoothDifferentials: smoothed }),
  };
  function withPrintedHk(options: CalculationOptions) {
    return options.hk ? { ...options, hk: { ...hkDefaults, ...options.hk } } : options;
  }
  const originalSettings = {
    hkDefaults,
    hkSettings: report.hkSettings,
    selectionCounts,
    formulas: report.printed.formulas,
    dftSettings: report.printed.dftSettings,
  };
  if (input.action === 'evidence')
    return JSON.stringify({
      sourceSha256: sha256,
      sample,
      branchSource: adsorptionPointCount === undefined ? branchSource : 'user-confirmed',
      counts: { adsorption: branches.adsorption.length, desorption: branches.desorption.length },
      unverifiedUnitPages,
      rejectedRows,
      reportedErrors: report.reportedErrors,
      originalSettings,
      summaryMetrics,
      sections: report.modelSections,
      features: isothermFeatures(
        branches.adsorption,
        branches.desorption,
        fitUptakeUnit,
        sample.gas,
        sample.temperatureK,
      ),
      originalBetTables: report.printed.tables
        .filter((t) => t.kind === 'bet')
        .map((t) =>
          betEvidence(
            t.rows.map((r) => ({
              pp0: Number(r[0]),
              uptake: Number(r[1]) * (t.headers[1].includes('mmol/g') ? stpVolumePerMmol : 1),
            })),
            branches.adsorption,
            t.pages,
            rejectedRows === 0 && unverifiedUnitPages.length === 0,
          ),
        ),
      artifacts: [],
    });
  const pdfSource = {
    sample: sample.name,
    sha256,
    kind: 'PDF' as const,
    isotherm: { ...sample, branches, uptakeUnit: fitUptakeUnit },
  };
  if (input.action === 'compare')
    return compareTrials(
      getRuntimeConfig().dataDir,
      input.trials.map((trial) => ({ ...trial, calculations: withPrintedHk(trial.calculations) })),
      pdfSource,
      abortSignal,
    );
  if (input.action === 'plot') {
    if (
      unverifiedUnitPages.length ||
      (branchSource === 'unknown' && adsorptionPointCount === undefined)
    )
      throw new Error('单位或分支未确认，不能绘图判型。');
    return plotIsotherm(
      getRuntimeConfig().dataDir,
      { sample: sample.name, sha256, branches, unit: fitUptakeUnit },
      abortSignal,
    );
  }
  const plan =
    input.action === 'supplement'
      ? await planSupplement(report, input.targets, input.calculations ?? {}, abortSignal)
      : undefined;
  const options = withPrintedHk(plan?.options ?? input.calculations ?? {});
  const results =
    input.action === 'export' && input.trialRef
      ? await loadTrial(getRuntimeConfig().dataDir, input.trialRef, pdfSource, abortSignal)
      : options.bet ||
          options.bjh ||
          options.nldft ||
          options.tplot ||
          options.langmuir ||
          options.hk ||
          options.dr ||
          options.da
        ? await calculateIsotherm(
            { ...sample, branches, uptakeUnit: 'cm3(STP)/g' },
            options,
            abortSignal,
          )
        : [];
  const branchLabel = adsorptionPointCount === undefined ? branchSource : 'user-confirmed';
  const recalculated = input.action === 'export' && !!(input.trialRef || input.calculations);
  if (recalculated && !results.some((r) => r.error === undefined))
    throw new Error(results.map((r) => r.error).join('；') || '没有完成的复算项目。');
  const details = await resultReceipt(
    {
      sample: sample.name,
      sha256,
      kind: 'PDF',
      isotherm: { ...sample, branches, uptakeUnit: fitUptakeUnit },
    },
    results,
    abortSignal,
    !(input.action === 'export' && input.trialRef),
  );
  let supplementPdf: string | undefined;
  let exportError: string | undefined;
  if (input.output?.formats.includes('pdf')) {
    const reflow =
      input.action === 'export' &&
      !input.calculations &&
      !input.trialRef &&
      (summaryMetrics.length ||
        hkMetrics.length ||
        hkPoints.length ||
        report.printed.tables.length);
    if (reflow || plan?.plan.length || results.some((result) => result.error === undefined)) {
      try {
        supplementPdf = await exportSupplementPdf(
          getRuntimeConfig().dataDir,
          recalculated
            ? {
                sample: {
                  name: sample.name,
                  gas: sample.gas,
                  temperatureK: sample.temperatureK,
                  massG: sample.massG,
                  completedAt: sample.completedAt,
                },
                branches,
                sha256,
                branchSource: branchLabel,
                summaryMetrics: [],
                uptakeUnit: fitUptakeUnit,
                measuredRows: points,
                sourceFormat: 'PDF',
                citations,
              }
            : { ...report, branchSource: branchLabel, citations },
          results,
          abortSignal,
          plan?.plan,
          input.output.language,
          input.output.pdfFitDetails,
        );
      } catch (error) {
        abortSignal?.throwIfAborted();
        exportError = error instanceof Error ? error.message : '生成补充 PDF 失败。';
      }
    } else exportError = '没有已完成的补算结果，未生成补充 PDF。';
  }
  const ads = new Set(branches.adsorption),
    des = new Set(branches.desorption);
  const workbook = input.output?.formats.includes('xlsx')
    ? await exportExcel(
        getRuntimeConfig().dataDir,
        {
          kind: 'PDF',
          provenance: { origin: 'PDF', originalSha256: sha256, unverifiedUnitPages, rejectedRows },
          citations,
          massG: sample.massG,
          completedAt: sample.completedAt,
          sourcePages:
            input.action === 'export' && !input.calculations && !input.trialRef
              ? report.sourcePages
              : undefined,
          gas: sample.gas,
          temperatureK: sample.temperatureK,
          sample: sample.name,
          sha256,
          unit: fitUptakeUnit,
          points: points.map((p) => ({
            ...p,
            branch: ads.has(p) ? 'adsorption' : des.has(p) ? 'desorption' : 'unknown',
          })),
          ...(recalculated
            ? {}
            : { metrics: summaryMetrics, printed: report.printed, hkMetrics, hkPoints }),
          notes: [
            `提取精度受原报告印刷位数限制；分支依据：${reportLabel(branchLabel)}；排除行数：${rejectedRows}`,
          ],
          supplementNotes: plan?.plan.map(
            (p) => `${reportLabel(p.target)}: ${reportLabel(p.status)} ${p.reason ?? ''}`,
          ),
        },
        results,
        abortSignal,
      )
    : undefined;
  return JSON.stringify({
    ...deliveryReceipt(details, supplementPdf, exportError, workbook),
    sample,
    reportSha256: sha256,
    originalSettings,
    citations,
    ...(workbook?.reportExcel &&
      input.action === 'export' &&
      !input.trialRef &&
      !input.calculations && {
        printedTables: report.printed.tables.map(({ title, pages, rows }, i) => ({
          sheet: `原表${i + 1} ${title}`,
          pages,
          rowCount: rows.length,
        })),
      }),
    summaryMetrics,
    hkMetrics,
    hkPointCount: hkPoints.length,
    modelSections: report.modelSections,
    pointCount: points.length,
    rejectedRows,
    unverifiedUnitPages,
    branchSource: branchLabel,
    adsorptionCount: branches.adsorption.length,
    desorptionCount: branches.desorption.length,
    ...(plan && { supplementPlan: plan.plan }),
  });
}
