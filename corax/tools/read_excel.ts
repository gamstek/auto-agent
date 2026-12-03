import { defineTool } from '@coraxjs/core/tools';
import { z } from 'zod';
import { openWorkbook, excelRange, describeCell } from '../lib/documents/excel';
export default defineTool({
  description:
    '读取本地 XLSX。只传路径列工作表，传 sheet 和 range 读取有界区域（默认 A1:H20）。返回值、格式及公式缓存，不执行公式。',
  inputSchema: z
    .strictObject({
      path: z.string().min(1),
      sheet: z.string().min(1).optional(),
      range: z.string().max(32).optional(),
      offset: z
        .number()
        .int()
        .nonnegative()
        .optional()
        .describe('超长单元格按 next 续读，偏移针对该单元格的 JSON 文本。'),
    })
    .refine((x) => !x.range || !!x.sheet, '指定区域时需要工作表名。'),
  label: { start: () => '读取 Excel 工作簿' },
  async execute(input, { abortSignal }) {
    const { workbook } = await openWorkbook(input.path, abortSignal);
    if (!input.sheet)
      return JSON.stringify({
        sheets: workbook.worksheets.map((s) => ({
          name: s.name,
          state: s.state,
          rows: s.rowCount,
          columns: s.columnCount,
        })),
      });
    const sheet = workbook.getWorksheet(input.sheet);
    if (!sheet) throw new Error('工作表不存在。');
    const r = excelRange(input.range ?? 'A1:H20');
    if ((r.right - r.left + 1) * (r.bottom - r.top + 1) > 500)
      throw new Error('一次最多读取 500 个单元格，请缩小区域。');
    if (input.offset !== undefined && (r.left !== r.right || r.top !== r.bottom))
      throw new Error('字符续读需要指定单个单元格。');
    const cells = [];
    let chars = 0;
    for (let i = r.top; i <= r.bottom; i++)
      for (let j = r.left; j <= r.right; j++) {
        const cell = describeCell(sheet.getCell(i, j));
        const serialized = JSON.stringify(cell);
        if (
          r.left === r.right &&
          r.top === r.bottom &&
          (serialized.length > 24000 || input.offset !== undefined)
        ) {
          const offset = input.offset ?? 0;
          if (offset > serialized.length) throw new Error('字符偏移超出单元格内容范围。');
          const text = serialized.slice(offset, offset + 8000),
            end = offset + text.length;
          return JSON.stringify({
            sheet: sheet.name,
            address: cell.address,
            encoding: 'cell-json',
            offset,
            text,
            truncated: end < serialized.length,
            next:
              end < serialized.length
                ? { path: input.path, sheet: sheet.name, range: cell.address, offset: end }
                : null,
          });
        }
        chars += serialized.length;
        if (chars > 24000)
          throw new Error(`区域内容超过返回上限，请缩小区域或单独读取 ${cell.address}。`);
        cells.push(cell);
      }
    return JSON.stringify({ sheet: sheet.name, range: input.range ?? 'A1:H20', cells });
  },
});
