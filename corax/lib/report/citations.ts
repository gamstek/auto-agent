import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { analysisProjectRoot } from './sicope/resources';
import { getRuntimeConfig } from '../config';
import { readPdfPages } from '../documents/pdf';

const citation = z.strictObject({
  file: z.union([
    z.enum([
      'MASTER_KB.md',
      'instrument_specs/计算引擎参数接口与物性常数表.md',
      'instrument_specs/计算模块报错码字典.md',
      'standards/IUPAC_2015_气体物理吸附比表面积与孔径分布评价技术报告.pdf',
      'standards/GB_T_19587-2017_气体吸附BET法测定固态物质比表面积.pdf',
      'standards/GB_T_21650.2-2008_气体吸附法分析介孔和大孔.pdf',
      'standards/GB_T_21650.3-2011_气体吸附法分析微孔.pdf',
    ]),
    z.string().regex(/^experience_cards\/EXP-[\p{L}\p{N}_.()-]+\.md$/u),
  ]),
  page: z.number().int().positive().optional().describe('标准 PDF 必填页码，line 为页内行号'),
  line: z.number().int().positive().describe('原文所在行，从 1 开始'),
  quote: z.string().trim().min(4).max(320).describe('该行内的连续原文，保留公式、标点和 Markdown'),
});
export const recommendations = z
  .array(
    z.strictObject({
      decision: z.string().trim().min(1).max(400).describe('推荐或排除的方法、参数和适用边界'),
      basis: z
        .string()
        .trim()
        .min(1)
        .max(600)
        .describe('样品页码或单元格、实测依据、试算及其与所引规则的关系'),
      sources: z.array(citation).min(1).max(6),
    }),
  )
  .min(1)
  .max(20);

// Only verify the location and wording. The model judges applicability.
export async function resolveCitations(
  items: z.infer<typeof recommendations>,
  root = analysisProjectRoot(),
  localLibrary?: string,
) {
  const files = new Map<string, string[]>();
  const references: { file: string; section: string; line: number; quote: string }[] = [];
  const conclusions = [];
  for (const { decision, basis, sources } of recommendations.parse(items)) {
    const numbers = new Set<number>();
    for (const { file, line, quote, page } of sources) {
      if (file.endsWith('.pdf') !== !!page) throw new Error('只有标准 PDF 引用需要指定页码。');
      const key = `${file}:${page ?? 0}`;
      if (!files.has(key)) {
        if (page) {
          const library =
            localLibrary ?? join(getRuntimeConfig().dataDir, 'workspace', 'gas_adsorption_kb');
          const result = await readPdfPages(join(library, file), undefined, {
            startPage: page,
            pageCount: 1,
          });
          files.set(key, result.pages[0].lines);
        } else {
          const lines = (
            await readFile(
              join(root, 'skills/device-automation/references/gas_adsorption_kb', file),
              'utf8',
            )
          ).split(/\r?\n/);
          if (file.startsWith('experience_cards/')) {
            const states = lines.filter((s) => /^status\s*:/.test(s));
            if (
              states.length !== 1 ||
              !/^status\s*:\s*["']?active["']?\s*(?:#.*)?$/.test(states[0])
            )
              throw new Error('仅能引用生效的经验卡。');
          }
          files.set(key, lines);
        }
      }
      const lines = files.get(key)!;
      if (!lines[line - 1]?.includes(quote) || /^#/.test(lines[line - 1]))
        throw new Error(`引文与 ${file}:${line} 正文不符，请核对原句。`);
      const section = page
        ? `第 ${page} 页`
        : (lines
            .slice(0, line)
            .reverse()
            .find((s) => /^#{1,6} /.test(s))
            ?.replace(/^#+\s+|`/g, '') ?? '');
      const index = references.findIndex(
        (r) => r.file === file && r.section === section && r.line === line && r.quote === quote,
      );
      numbers.add(index >= 0 ? index + 1 : references.push({ file, line, section, quote }));
    }
    conclusions.push({ decision, basis, markers: [...numbers].map((n) => `[${n}]`).join('') });
  }
  return { conclusions, references };
}
export type CitationReport = Awaited<ReturnType<typeof resolveCitations>>;
