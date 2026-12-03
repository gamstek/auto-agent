import { defineTool } from '@coraxjs/core/tools';
import { z } from 'zod';
import { readPdfPages } from '../lib/documents/pdf';
export default defineTool({
  description: '读取本地 PDF 指定页的文本层，按页返回文本；无文本层不做 OCR。',
  inputSchema: z.strictObject({
    path: z.string().min(1),
    startPage: z.number().int().positive().default(1),
    pageCount: z.number().int().min(1).max(8).default(1),
    offset: z
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe('起始页的字符偏移，用于接续较长的单页。'),
  }),
  label: { start: () => '读取 PDF 文本' },
  async execute(input, { abortSignal }) {
    const { pages, totalPages } = await readPdfPages(input.path, abortSignal, input);
    let budget = 20000;
    const output = [];
    let next: { startPage: number; offset: number } | null = null;
    for (const page of pages) {
      const text = page.lines.join('\n'),
        offset = page.page === input.startPage ? input.offset : 0;
      if (offset > text.length) throw new Error('字符偏移超出页内文本范围。');
      const chunk = text.slice(offset, offset + budget);
      budget -= chunk.length;
      output.push({ page: page.page, text: chunk, hasText: !!text.length });
      if (offset + chunk.length < text.length) {
        next = { startPage: page.page, offset: offset + chunk.length };
        break;
      }
      if (!budget) break;
    }
    const last = output.at(-1)!.page;
    if (!next && last < totalPages) next = { startPage: last + 1, offset: 0 };
    return JSON.stringify({
      totalPages,
      pages: output,
      truncated: !!next && next.startPage <= pages.at(-1)!.page,
      next,
    });
  },
});
