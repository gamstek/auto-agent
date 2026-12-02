import { z } from 'zod';
import { calculationOptionsSchema, isothermSchema, modelIdSchema } from './contracts';
import { supplementTarget } from './supplement';

const pdf = z.strictObject({
  type: z.literal('pdf'),
  path: z.string().min(1),
  expectedSamName: z.string().min(1).optional(),
  expectedPort: z.number().int().positive().optional(),
  adsorptionPointCount: z.number().int().nonnegative().optional(),
});
const sam = z.strictObject({
  type: z.literal('sam'),
  path: z.string().min(1),
  uptakeUnit: isothermSchema.shape.uptakeUnit.describe('按仪器记录确认原始 Q 的单位。'),
});
const fileSource = z.discriminatedUnion('type', [sam, pdf]);
const source = z.discriminatedUnion('type', [
  pdf,
  sam,
  z.strictObject({ type: z.literal('isotherm'), data: isothermSchema }),
]);
const output = z.strictObject({
  formats: z
    .array(z.enum(['pdf', 'xlsx', 'csv']))
    .min(1)
    .max(3)
    .refine((f) => new Set(f).size === f.length, '输出格式不能重复。'),
  language: z.enum(['zh-CN', 'en']).optional().describe('PDF 语言，默认中文。'),
});
const calculations = calculationOptionsSchema
  .strict()
  .refine(
    (c) => !!(c.bet || c.bjh || c.nldft),
    '请指定 BET、BJH 或 NLDFT；只读取数据时省略 calculations。',
  );

export const reportInput = z
  .discriminatedUnion('action', [
    z.strictObject({ action: z.literal('inspect'), source: fileSource }),
    z.strictObject({ action: z.literal('analyze'), source, calculations }),
    z.strictObject({
      action: z.literal('export'),
      source: fileSource,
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
      source: pdf.pick({ type: true, path: true }),
      offset: z.number().int().nonnegative().default(0),
      limit: z.number().int().min(1).max(100).default(40),
    }),
    z.strictObject({ action: z.literal('inspect_model'), modelId: modelIdSchema }),
    z.strictObject({ action: z.literal('list_models') }),
    z.strictObject({ action: z.literal('list_ads') }),
  ])
  .superRefine((req, ctx) => {
    if (req.action !== 'export' && req.action !== 'supplement') return;
    const fail = (field: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [field], message });
    const formats = req.output?.formats ?? [];
    if (req.action === 'supplement' && req.calculations) {
      const { bet, nldft, bjh } = req.calculations;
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
    if (formats.includes('csv') && req.source.type !== 'sam')
      fail('output', '原始点 CSV 仅适用于 SAM 源文件。');
    if (req.output?.language && !formats.includes('pdf'))
      fail('output', '只有导出 PDF 时才需要指定语言。');
    if (
      req.action === 'export' &&
      req.source.type === 'pdf' &&
      formats.includes('pdf') &&
      !req.calculations
    )
      fail('calculations', '从已有 PDF 生成补充 PDF 需要指定复算项目，或用 supplement 指定目标。');
  });
export type ReportRequest = z.infer<typeof reportInput>;
