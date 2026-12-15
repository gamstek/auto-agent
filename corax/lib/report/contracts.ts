import { z } from 'zod';
import { modelIds } from './sicope/models';

const pressure = z.number().min(0).max(1.1);
const pressureRange = { minPP0: pressure.optional(), maxPP0: pressure.optional() };
const reportPoints = z
  .boolean()
  .optional()
  .describe('仅按 PDF 原表选点复算；无法匹配实测点时报错。');
const film = z.enum(['harkins-jura', 'halsey', 'carbon-black-stsa', 'broekhoff-de-boer', 'type-1']);
const point = z.object({
  pp0: pressure.positive(),
  uptake: z.number().nonnegative(),
  pressureMmHg: z.number().nonnegative().optional(),
  targetPP0: pressure.optional(),
});
export const modelIdSchema = z.enum(modelIds);

export const isothermSchema = z
  .object({
    gas: z.string().trim().min(1).max(40),
    temperatureK: z.number().positive().max(1000),
    uptakeUnit: z.enum(['cm3(STP)/g', 'mmol/g']),
    branches: z
      .object({
        adsorption: z.array(point.strict()).max(2000).default([]),
        desorption: z.array(point.strict()).max(2000).default([]),
      })
      .strict(),
  })
  .strict();

// Parsed PDF points also carry page and row metadata. Validate the same values
// without discarding that provenance from the calculation input.
export const calculationInputSchema = isothermSchema
  .extend({
    branches: z
      .object({
        adsorption: z.array(point.loose()).max(2000),
        desorption: z.array(point.loose()).max(2000),
      })
      .strict(),
  })
  .strip();

export const calculationOptionsSchema = z.object({
  langmuir: z
    .strictObject({
      ...pressureRange,
      useReportPoints: reportPoints,
      minPressureMmHg: z.number().nonnegative().optional(),
      maxPressureMmHg: z.number().positive().optional(),
      saturationMmHg: z.number().positive().optional(),
    })
    .optional(),
  tplot: z
    .strictObject({
      thickness: film,
      useReportPoints: reportPoints,
      minPP0: pressure.optional(),
      areaCorrection: z.number().positive().optional(),
      totalArea: z
        .union([z.literal('bet'), z.literal('langmuir'), z.number().positive()])
        .optional(),
      maxPP0: pressure.optional().describe('已知毛细凝聚开始时，可限制参与拟合的最高相对压力。'),
      minThicknessA: z.number().nonnegative().optional(),
      maxThicknessA: z.number().positive().optional(),
    })
    .optional(),
  adsId: z.string().trim().min(1).max(100).optional(),
  bet: z
    .object({
      ...pressureRange,
      crossSectionNm2: z.number().positive().max(10).optional(),
      useReportPoints: reportPoints,
      betsi: z
        .object({
          minPoints: z.number().int().min(3).max(2000).optional(),
          minRSquared: z.number().min(0).max(1).optional(),
          maxPressureErrorPercent: z.number().min(0).max(100).optional(),
        })
        .strict()
        .optional(),
    })
    .strict()
    .optional(),
  nldft: z
    .array(
      z
        .object({
          modelId: modelIdSchema,
          pointSelection: z
            .enum(['measured', 'opt'])
            .optional()
            .describe(
              '默认 opt：在实测范围内按核压力网格自动选点、对数孔宽样条反演；measured 为独立离散实测点模式。',
            ),
          branch: z.enum(['adsorption', 'desorption']).optional(),
          ...pressureRange,
          lambda: z
            .number()
            .min(0)
            .max(1000)
            .optional()
            .describe('固定物理 λ，复现时按原报告填写，不是 log10(λ)。'),
          scanLambda: z
            .number()
            .positive()
            .max(1000)
            .optional()
            .describe('OPT 扫描时追加的配置 λ，缺省 0.2，不与固定 lambda 同用。'),
          gridStart: z
            .enum(['gas', 'kernel'])
            .optional()
            .describe(
              'OPT 孔宽网格下界：gas 按气体（G12 桌面版），kernel 按核首列（开发说明版）。',
            ),
          poreWidthEdgesNm: z.array(z.number().positive().max(10000)).min(1).max(30).optional(),
        })
        .strict(),
    )
    .min(1)
    .max(4)
    .optional(),
  bjh: z
    .array(
      z
        .object({
          branch: z.enum(['adsorption', 'desorption']),
          ...pressureRange,
          minDiameterNm: z.number().positive().optional(),
          maxDiameterNm: z.number().positive().optional(),
          thickness: film.optional(),
          rangeMode: z
            .enum(['query', 'adjacent', 'all'])
            .optional()
            .describe('query 按压力和孔宽筛点；adjacent 按孔宽两端各保留邻点；all 全范围。'),
          cumulative: z.enum(['descending', 'ascending']).optional(),
          correction: z.enum(['standard', 'kjs']).optional(),
          fraction: z.number().min(0).max(1).optional(),
          kelvinFactorNm: z.number().positive().optional(),
        })
        .strict(),
    )
    .min(1)
    .max(2)
    .optional(),
});

export type CalculationOptions = z.infer<typeof calculationOptionsSchema>;
