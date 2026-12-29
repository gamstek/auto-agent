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
export const modelIdSchema = z.enum(modelIds).describe('仅使用 list_models 已确认安装的模型核。');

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

const dubinin = { ...pressureRange, beta: z.number().positive().optional() };
const exponent = z.number().min(1).max(4);
export const calculationOptionsSchema = z.object({
  hk: z
    .strictObject({
      poreGeometry: z.int().min(0).max(2).optional().describe('0 狭缝，1 SF 圆柱，2 球形'),
      currentAdsorbent: z
        .int()
        .min(0)
        .max(4)
        .optional()
        .describe('0 磷酸铝，1 硅铝酸盐，2 Ross/Olivier 碳，3 原始 HK 碳，4 沸石'),
      // Model providers require a single items schema, not draft-7 tuple arrays.
      isothermRange: z.array(pressure).length(2).optional().describe('相对压力 [下限, 上限]'),
      enteredInteractionParameter: z
        .number()
        .positive()
        .optional()
        .describe(
          '仅在用户明确选择手动输入时填写（erg·cm⁴）。仪器选择“计算”时省略，使用物性完整精度，显示值已舍入。',
        ),
      bSmoothDifferentials: z.boolean().optional().describe('按仪器的平滑等温线计算微分孔体积。'),
      applyChengYangCorrection: z.boolean().optional(),
      HKRangeStart: pressure.optional(),
      HKRangeEnd: pressure.optional(),
    })
    .optional(),
  dr: z.strictObject(dubinin).optional(),
  da: z
    .strictObject({
      ...dubinin,
      exponent: exponent.optional().describe('固定指数；省略时自动寻优'),
      fallbackExponent: exponent.optional().describe('自动寻优失效时的固定指数，默认 2'),
    })
    .optional(),
  langmuir: z
    .strictObject({
      minPressureMmHg: z
        .number()
        .nonnegative()
        .optional()
        .describe('SiCOPE 拟合压力下限 (mmHg)。下限为 0 时传 0，省略默认 0.001。'),
      maxPressureMmHg: z
        .number()
        .positive()
        .optional()
        .describe('SiCOPE 拟合压力上限 (mmHg)，可小于 1。'),
      pressureUnit: z
        .enum(['mmHg', 'P/P0'])
        .optional()
        .describe('Langmuir 拟合范围默认 mmHg。仅在明确按相对压力筛选时指定 P/P0。'),
      minPP0: pressure.optional().describe('仅用于明确指定 P/P0 的相对压力下限。'),
      maxPP0: pressure.optional().describe('仅用于明确指定 P/P0 的相对压力上限。'),
      useReportPoints: reportPoints,
      isothermRangeMmHg: z
        .array(z.number().nonnegative())
        .length(2)
        .refine((range) => range[1] > 0, '等温线压力上限必须为正。')
        .optional()
        .describe('独立等温线绝对压力范围，与 mmHg 拟合范围取交集。仅在已知时提供。'),
      excludeAdsorptionPoints: z
        .array(z.int().min(1).max(2000))
        .max(2000)
        .optional()
        .describe('明确排除的吸附支点号，按筛选前原序从 1 开始。'),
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
      surfaceAreaCalThresholdValue: z
        .union([z.number().positive().lt(1), z.literal('rouquerol')])
        .optional()
        .describe(
          '单点 BET 目标相对压力，默认 0.30；rouquerol 取吸附支 Q(1-P/P0) 首个严格局部极大值。',
        ),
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
          geometry: z
            .union([z.literal(0), z.literal(1), z.literal(3)])
            .optional()
            .describe(
              '按实体核自动绑定：0 狭缝，1 圆柱，3 混合。显式指定时必须一致。modelQ002 的 maxPP0 上限为 0.989。',
            ),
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
