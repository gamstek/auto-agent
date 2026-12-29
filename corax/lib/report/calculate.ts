import {
  calculationInputSchema,
  calculationOptionsSchema,
  type CalculationOptions,
} from './contracts';
import { stpVolumePerMmol, type Branch, type Isotherm, type Point } from './isotherm';
import { loadModel, modelInfo } from './sicope/models';
import { normalizeGas, selectAds } from './sicope/resources';
import { fitBet, singlePointBet } from './solvers/bet';
import { fitLangmuir, fitTPlot } from './solvers/linear-models';
import { fitNldft } from './solvers/nldft';
import { selectBetWindow } from './solvers/betsi';
import { fitBjh } from './solvers/bjh';
import { fitDubinin } from './solvers/dubinin';
import { fitHk } from './solvers/hk';
import { sumPoreBands } from './solvers/pore-bands';
import { dftDiagnostics } from './solvers/dft-diagnostics';

function assertRange(min?: number, max?: number) {
  if (min !== undefined && max !== undefined && min >= max)
    throw new Error('起始相对压力必须小于结束相对压力。');
}

/** Shared calculation entry point for parsed reports and structured isotherms. */
export async function calculateIsotherm(
  data: Isotherm,
  options: CalculationOptions,
  signal?: AbortSignal,
  projectRoot?: string,
) {
  const {
    gas: suppliedGas,
    temperatureK: temperature,
    branches,
    uptakeUnit,
  } = calculationInputSchema.parse(data);
  const { bet, bjh, nldft, adsId, langmuir, tplot, hk, dr, da } =
    calculationOptionsSchema.parse(options);
  if (!bet && !bjh && !nldft && !langmuir && !tplot && !hk && !dr && !da) return [];
  const results = [];
  const gas = normalizeGas(suppliedGas);
  signal?.throwIfAborted();
  // Kernel-only inversion uses the measured STP uptake and does not need an
  // unrelated ADS profile. All methods consuming ADS constants still require it.
  let properties: Awaited<ReturnType<typeof selectAds>> | undefined;
  let adsError: unknown;
  if (adsId || bet || langmuir || tplot || hk || dr || da || bjh) {
    try {
      properties = await selectAds(gas, temperature, adsId, projectRoot);
    } catch (error) {
      if (!nldft?.length || adsId) throw error;
      adsError = error;
    }
  }
  const pointsFor = (branch: Branch): Point[] => {
    const points = branches[branch];
    if (!points.length)
      throw new Error(
        `没有可计算的${branch === 'adsorption' ? '吸附' : '脱附'}支数据，请确认分支。`,
      );
    if (uptakeUnit !== 'mmol/g') return points;
    return points.map((point) => {
      const uptake = point.uptake * stpVolumePerMmol;
      if (!Number.isFinite(uptake)) throw new Error('吸附量换算后超出可计算范围。');
      return { ...point, uptake };
    });
  };
  function fitPoints(method: 'bet' | 'langmuir' | 'tplot', useReportPoints?: boolean) {
    const points = pointsFor('adsorption');
    if (!useReportPoints) return points;
    const chosen = points.filter((p) => p.reportUse?.[method] !== undefined);
    if (
      !chosen.length ||
      branches.desorption.some((p) => (p as Point).reportUse?.[method] !== undefined)
    )
      throw new Error('未能唯一匹配 PDF 原选点与实测吸附支，请核对原表。');
    return method === 'langmuir' ? points : chosen;
  }
  if (bet) {
    try {
      if (!properties) throw adsError;
      const {
        betsi,
        minPP0 = betsi || bet.useReportPoints ? 0 : 0.045,
        maxPP0 = betsi || bet.useReportPoints ? 1 : 0.31,
        crossSectionNm2,
      } = bet;
      if (bet.useReportPoints && (betsi || bet.minPP0 !== undefined || bet.maxPP0 !== undefined))
        throw new Error('原选点不能与 BETSI 或自定义区间同时使用。');
      assertRange(minPP0, maxPP0);
      const area = crossSectionNm2 ?? properties.crossSectionNm2;
      if (area <= 0) throw new Error('该 .ADS 未提供有效的 BET 分子横截面积。');
      const betPoints = fitPoints('bet', bet.useReportPoints);
      const singlePoint = singlePointBet(
        pointsFor('adsorption'),
        area,
        bet.surfaceAreaCalThresholdValue,
      );
      const multi = betsi
        ? selectBetWindow(betPoints, minPP0, maxPP0, area, betsi, signal)
        : fitBet(betPoints, minPP0, maxPP0, area);
      if (bet.surfaceAreaCalThresholdValue === 'rouquerol') {
        if (!singlePoint)
          multi.warnings.push('未找到明确的 Rouquerol 局部极大值，未计算单点面积。');
        else if (!multi.selected.some((p) => p.pp0 === singlePoint.measuredPP0))
          multi.warnings.push('Rouquerol 首个极大值点不在多点 BET 选点中。');
      }
      results.push({
        model: 'BET' as const,
        branch: 'adsorption',
        parameters: {
          minPP0: bet.useReportPoints ? Math.min(...betPoints.map((p) => p.pp0)) : minPP0,
          maxPP0: bet.useReportPoints ? Math.max(...betPoints.map((p) => p.pp0)) : maxPP0,
          useReportPoints: !!bet.useReportPoints,
          crossSectionSource: crossSectionNm2 === undefined ? 'ads' : 'override',
        },
        properties,
        singlePoint,
        ...multi,
      });
    } catch (error) {
      signal?.throwIfAborted();
      results.push({
        model: 'BET' as const,
        betsiEnabled: !!bet.betsi,
        error: (error as Error).message,
      });
    }
  }
  if (langmuir) {
    try {
      if (!properties) throw adsError;
      results.push({
        model: 'Langmuir' as const,
        branch: 'adsorption',
        properties,
        ...fitLangmuir(
          fitPoints('langmuir', langmuir.useReportPoints),
          langmuir,
          properties.crossSectionNm2,
        ),
      });
    } catch (e) {
      results.push({
        model: 'Langmuir' as const,
        branch: 'adsorption',
        error: (e as Error).message,
      });
    }
  }
  if (tplot) {
    try {
      if (!properties) throw adsError;
      const b = results.find(
        (r) => r.model === (tplot.totalArea === 'langmuir' ? 'Langmuir' : 'BET'),
      );
      results.push({
        model: 't-Plot' as const,
        branch: 'adsorption',
        properties,
        ...fitTPlot(
          fitPoints('tplot', tplot.useReportPoints),
          tplot,
          properties.densityConversionFactor,
          typeof tplot.totalArea === 'number'
            ? tplot.totalArea
            : b && b.error === undefined
              ? b.areaM2G
              : undefined,
          branches.desorption.length ? pointsFor('desorption') : [],
        ),
      });
    } catch (e) {
      results.push({ model: 't-Plot' as const, branch: 'adsorption', error: (e as Error).message });
    }
  }
  for (const [model, spec] of [
    ['HK', hk],
    ['DR', dr],
    ['DA', da],
  ] as const) {
    if (!spec) continue;
    signal?.throwIfAborted();
    try {
      if (!properties) throw adsError;
      const points = pointsFor('adsorption');
      const density = properties.densityConversionFactor;
      if (!(density > 0)) throw new Error('缺少有效的液体体积换算系数。');
      const fit =
        model === 'HK'
          ? fitHk(points, spec, gas, temperature, density)
          : await fitDubinin(
              model,
              points,
              spec,
              gas,
              temperature,
              density,
              properties.crossSectionNm2,
              signal,
            );
      results.push({ ...fit, branch: 'adsorption' as const, properties });
    } catch (e) {
      signal?.throwIfAborted();
      results.push({ model, branch: 'adsorption' as const, error: (e as Error).message });
    }
  }
  for (const spec of bjh ?? []) {
    signal?.throwIfAborted();
    try {
      if (!properties) throw adsError;
      const points = pointsFor(spec.branch);
      // SiCOPE starts the desorption calculation from the adsorption turning point.
      // Require real desorption measurements first; the shared point is not a substitute.
      const turningPoint =
        spec.branch === 'desorption' && branches.adsorption.length
          ? pointsFor('adsorption')
              .filter((p) => p.pp0 < 0.9998)
              .at(-1)
          : undefined;
      const factor = properties.bjhAdsorbateFactorAngstrom[spec.branch];
      // G12's standard nitrogen fallback when the native property is absent or zero.
      const fallback = gas === 'N2' && Math.abs(temperature - 77.35) <= 1 ? 0.953 : undefined;
      const kelvin = spec.kelvinFactorNm ?? (factor && factor > 0 ? factor / 10 : fallback);
      if (!kelvin)
        throw new Error('所选 .ADS 缺少有效的本分支 BJH 系数，请提供已确认的 kelvinFactorNm。');
      results.push({
        model: 'BJH' as const,
        branch: spec.branch,
        properties,
        kelvinFactorSource:
          spec.kelvinFactorNm !== undefined
            ? 'override'
            : factor && factor > 0
              ? 'ads'
              : 'g12-nitrogen-default',
        ...fitBjh(points, spec, properties.densityConversionFactor, kelvin, turningPoint),
      });
    } catch (error) {
      results.push({ model: 'BJH' as const, branch: spec.branch, error: (error as Error).message });
    }
  }
  for (const { modelId, branch, poreWidthEdgesNm, ...parameters } of nldft ?? []) {
    signal?.throwIfAborted();
    try {
      assertRange(parameters.minPP0, parameters.maxPP0);
      const kernel = await loadModel(modelId, projectRoot);
      const info = modelInfo(kernel);
      if (parameters.geometry !== undefined && parameters.geometry !== info.geometryCode)
        throw new Error(`${modelId} 的孔形编号应为 ${info.geometryCode}。`);
      parameters.geometry = info.geometryCode;
      if (modelId === 'modelQ002') {
        parameters.maxPP0 ??= 0.989;
        if (parameters.maxPP0 > 0.989) throw new Error('modelQ002 的相对压力上限不得超过 0.989。');
        assertRange(parameters.minPP0, parameters.maxPP0);
      }
      if (kernel.gas !== gas || Math.abs(kernel.temperatureK - temperature) > 1)
        throw new Error('实验气体或温度与模型核不匹配。');
      if (kernel.branch && branch && kernel.branch !== branch)
        throw new Error('选定的分支与模型文件标明的分支不一致。');
      const selected = branch ?? kernel.branch ?? 'adsorption';
      const pointSelection = parameters.pointSelection ?? 'opt';
      const fit = await fitNldft(kernel, pointsFor(selected), {
        ...parameters,
        pointSelection,
        poreWidthEdgesNm,
        signal,
      });
      results.push({
        model: 'NLDFT' as const,
        kernel: info,
        diagnostics: dftDiagnostics(
          fit,
          branches.adsorption.length ? pointsFor('adsorption') : [],
          kernel.transitions,
        ),
        branch: selected,
        options: parameters,
        properties: properties ?? null,
        fitPointCount: fit.fit.length,
        ...fit,
        poreBands:
          'poreBands' in fit
            ? fit.poreBands
            : fit.converged
              ? sumPoreBands(fit.distribution, poreWidthEdgesNm)
              : [],
      });
    } catch (error) {
      signal?.throwIfAborted();
      results.push({ model: 'NLDFT' as const, modelId, error: (error as Error).message });
    }
  }
  return results;
}
