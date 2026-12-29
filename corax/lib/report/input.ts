import { z } from 'zod';
import { calculationOptionsSchema, isothermSchema, modelIdSchema } from './contracts';
import { supplementTarget } from './supplement';
import { excelSource } from './sources/excel';
import { recommendations } from './citations';

const pdf = z.strictObject({
  type: z.literal('pdf'),
  path: z.string().min(1),
  expectedSamName: z
    .string()
    .min(1)
    .optional()
    .describe('仅核对用户提供的文件名与 PDF 印刷记录，无需查找文件。'),
  expectedPort: z.number().int().positive().optional(),
  adsorptionPointCount: z.number().int().nonnegative().optional(),
});
const fileSource = z.discriminatedUnion('type', [pdf, excelSource]);
const source = z.discriminatedUnion('type', [
  pdf,
  excelSource,
  z.strictObject({ type: z.literal('isotherm'), data: isothermSchema }),
]);
const output = z.strictObject({
  recommendations: recommendations
    .optional()
    .describe('出具推荐报告时传入，正文和文末引用按原文自动核对编号。'),
  formats: z
    .array(z.enum(['pdf', 'xlsx']))
    .min(1)
    .max(2)
    .refine((f) => new Set(f).size === f.length, '输出格式不能重复。'),
  language: z.enum(['zh-CN', 'en']).optional().describe('PDF 语言，默认中文。'),
  pdfFitDetails: z
    .boolean()
    .optional()
    .describe('仅当用户明确要求在 PDF 中提供等温线逐点拟合明细时设为 true，默认省略。'),
});
const calculations = calculationOptionsSchema
  .strict()
  .superRefine(({ langmuir }, ctx) => {
    if (!langmuir) return;
    const relative = langmuir.minPP0 !== undefined || langmuir.maxPP0 !== undefined;
    if (relative !== (langmuir.pressureUnit === 'P/P0'))
      ctx.addIssue({
        code: 'custom',
        path: ['langmuir'],
        message:
          'Langmuir 拟合范围默认是 mmHg，请使用 minPressureMmHg、maxPressureMmHg。明确按相对压力选点时，使用 pressureUnit="P/P0" 和 minPP0、maxPP0。',
      });
  })
  .refine(
    (c) => !!(c.bet || c.bjh || c.nldft || c.langmuir || c.tplot || c.hk || c.dr || c.da),
    '请指定至少一种计算方法；只读取数据时省略 calculations。',
  );

export const reportInput = z
  .discriminatedUnion('action', [
    z.strictObject({ action: z.literal('cite'), recommendations }),
    z.strictObject({ action: z.literal('evidence'), source: fileSource }),
    z.strictObject({
      action: z.literal('compare'),
      source: fileSource,
      trials: z
        .array(z.strictObject({ id: z.string().trim().min(1).max(80), calculations }))
        .min(1)
        .max(12)
        .refine((ts) => new Set(ts.map((t) => t.id)).size === ts.length, '候选标识必须唯一。'),
    }),
    z.strictObject({ action: z.literal('plot'), source: fileSource }),
    z.strictObject({
      action: z.literal('inspect'),
      source: fileSource,
    }),
    z.strictObject({ action: z.literal('analyze'), source, calculations }),
    z.strictObject({
      action: z.literal('export'),
      source: fileSource,
      trialRef: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
      calculations: calculations.optional(),
      output,
    }),
    z.strictObject({
      action: z.literal('supplement'),
      source: pdf,
      targets: z.array(supplementTarget).min(1).max(4),
      calculations: calculationOptionsSchema.strict().optional(),
      output: output.optional(),
    }),
    z.strictObject({
      action: z.literal('get_points'),
      series: z.enum(['isotherm', 'hk']).optional(),
      source: pdf.pick({ type: true, path: true }),
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(100).default(40),
    }),
    z.strictObject({ action: z.literal('inspect_model'), modelId: modelIdSchema }),
    z.strictObject({
      action: z.literal('list_models'),
      gas: z.string().trim().min(1).max(40).optional(),
      temperatureK: z.number().positive().max(1000).optional(),
      geometry: z.union([z.literal(0), z.literal(1), z.literal(3)]).optional(),
    }),
    z.strictObject({ action: z.literal('list_ads') }),
  ])
  .superRefine((req, ctx) => {
    if (req.action !== 'export' && req.action !== 'supplement') return;
    const fail = (field: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message });
    const formats = req.output?.formats ?? [];
    if (req.action === 'export' && req.trialRef && req.calculations)
      fail('calculations', '导出时引用已有试算或指定计算参数，不能同时使用。');
    if (req.action === 'supplement' && req.calculations) {
      const { bet, nldft, bjh } = req.calculations;
      if (req.calculations.hk || req.calculations.dr || req.calculations.da)
        fail('calculations', 'HK、DR 和 DA 请用 analyze 或 export 指定复算。');
      if (req.calculations.langmuir || req.calculations.tplot)
        fail('calculations', 'Langmuir 和 t-Plot 请用 analyze 或 export 指定复算。');
      if (bet && !req.targets.includes('bet'))
        fail('calculations', 'BET 参数需要对应的 bet 补算目标。');
      if (nldft && !req.targets.includes('nldft'))
        fail('calculations', 'NLDFT 参数需要对应的 nldft 补算目标。');
      for (const { branch } of bjh ?? [])
        if (!req.targets.includes(`bjh_${branch}`))
          fail('calculations', `BJH ${branch} 参数需要对应的 bjh_${branch} 补算目标。`);
      if (new Set(bjh?.map((spec) => spec.branch)).size !== (bjh?.length ?? 0))
        fail('calculations', '同一个 BJH 补算分支只能指定一组参数。');
    }
    if (req.output?.language && !formats.includes('pdf'))
      fail('output', '只有导出 PDF 时才需要指定语言。');
  });
export type ReportRequest = z.infer<typeof reportInput>;
