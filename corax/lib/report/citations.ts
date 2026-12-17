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
  explanation: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe(
      '用一句通俗的话说明这条规则适用于什么条件、对当前选择有何影响。勿复述接口或抄公式。与原文分开展示。',
    ),
  section: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe('推荐填写规则 ID（如 DFT-001）或小节号（如 1.1），工具核对章节并提取原文。'),
  keyword: z
    .string()
    .trim()
    .min(2)
    .max(80)
    .optional()
    .describe('可选：需要节选时使用正文行内唯一的短语，整行或整行表格无需传入。'),
  quote: z
    .string()
    .trim()
    .min(4)
    .max(320)
    .optional()
    .describe('通常省略，由工具提取。仅在核验已有逐字引文时填写。'),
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
  const references: {
    file: string;
    section: string;
    line: number;
    quote: string;
    table?: string;
    explanation?: string;
    context?: string;
  }[] = [];
  const conclusions = [];
  for (const { decision, basis, sources } of recommendations.parse(items)) {
    const numbers = new Set<number>();
    for (const {
      file,
      line,
      quote: supplied,
      page,
      section: expected,
      keyword,
      explanation,
    } of sources) {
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
      const body = lines[line - 1]?.trim();
      const location = `${file}${page ? ` 第 ${page} 页` : ''}:${line}`;
      if (!body || /^#|^```|^[|\s:-]+$/.test(body))
        throw new Error(`引文与 ${location} 正文不符，请选取有内容的正文行。`);
      const section = page
        ? `第 ${page} 页`
        : (lines
            .slice(0, line)
            .reverse()
            .find((s) => /^#{1,6} /.test(s))
            ?.replace(/^#+\s+|`/g, '') ?? '');
      if (expected) {
        const id = section.match(/\b[A-Z]+-\d+\b/)?.[0];
        const number = section.match(/^\d+(?:\.\d+)*/)?.[0];
        if (![id, number, section].includes(expected.replace(/^§\s*/, '')))
          throw new Error(`${location} 所属章节为 ${section}，与 ${expected} 不符。`);
      }
      if (supplied && !body.includes(supplied))
        throw new Error(`引文与 ${location} 正文不符。可省略 quote，按行提取。`);
      let quote = supplied ?? body.replace(/^(?:[-*+] |\d+\. )\s*/, '');
      if (keyword) {
        const at = quote.indexOf(keyword);
        if (at < 0 || at !== quote.lastIndexOf(keyword))
          throw new Error(`${location} 无法唯一定位关键词，请核对或换用更具体的短语。`);
        if (!supplied) {
          const start = quote.slice(0, at).search(/[^。！？；|]*$/u);
          const end = at + keyword.length;
          const next = quote.slice(end).search(/[。！？；|]/u);
          quote = quote
            .slice(start, next < 0 ? undefined : end + next + (quote[end + next] === '|' ? 0 : 1))
            .trim();
        }
      }
      // A complete GFM row only renders as a table with its original header.
      // Never infer column names from the model's description or a partial quote.
      let table: string | undefined;
      if (!page && quote === body && /^\|.*\|$/.test(body)) {
        let header = line - 1;
        while (header > 0 && lines[header - 1].trim().startsWith('|')) header--;
        const divider = lines[header + 1]?.trim();
        if (header + 1 < line - 1 && divider && /^\|(?:\s*:?-+:?\s*\|)+$/.test(divider)) {
          table = [lines[header].trim(), divider, body].join('\n');
        }
      }
      // The model-supplied quote limit does not apply to a row read from disk.
      if (!quote || quote.length > 2048)
        throw new Error(`${location} 请用 keyword 定位短句或提供不超过 320 字的连续原文。`);
      const index = references.findIndex(
        (r) => r.file === file && r.section === section && r.line === line && r.quote === quote,
      );
      const context = !page && body.startsWith('|') ? body.split('|')[1]?.trim() : undefined;
      if (index >= 0) {
        if (explanation) references[index].explanation ??= explanation;
        numbers.add(index + 1);
      } else
        numbers.add(
          references.push({
            file,
            line,
            section,
            quote,
            ...(table && { table }),
            ...(context && { context }),
            ...(explanation && { explanation }),
          }),
        );
    }
    conclusions.push({ decision, basis, markers: [...numbers].map((n) => `[${n}]`).join('') });
  }
  return { conclusions, references };
}
export type CitationReport = Awaited<ReturnType<typeof resolveCitations>>;
