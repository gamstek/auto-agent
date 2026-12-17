import { z } from 'zod';
import { openWorkbook, excelRange } from '../../documents/excel';
import { isothermSchema } from '../contracts';
import { reportLabel } from '../display';
import {
  displaySheet,
  firstDisplayRow,
  reportFormatId,
  workbookProvenance,
  type WorkbookProvenance,
} from '../workbook-format';

const column = z.string().regex(/^[A-Z]{1,3}$/);
const mapping = z.strictObject({
  sheet: z.string().min(1),
  firstRow: z.number().int().positive(),
  lastRow: z.number().int().positive(),
  pressureColumn: column,
  uptakeColumn: column,
  absolutePressureColumn: column.optional().describe('绝对压力列，仅限 mmHg'),
  branch: z.union([
    z.enum(['adsorption', 'desorption']),
    z.strictObject({ column, adsorption: z.string().min(1), desorption: z.string().min(1) }),
  ]),
  gas: isothermSchema.shape.gas,
  temperatureK: isothermSchema.shape.temperatureK,
  uptakeUnit: isothermSchema.shape.uptakeUnit,
});
export const excelSource = z.strictObject({
  type: z.literal('xlsx'),
  path: z.string().min(1),
  mapping: mapping
    .optional()
    .describe('自定义文件必须显式给出工作表、数据行、压力/吸附量列、分支及测量条件。'),
});
export async function readExcelIsotherm(input: z.infer<typeof excelSource>, signal?: AbortSignal) {
  const { workbook, sha256 } = await openWorkbook(input.path, signal);
  const metadata = workbook.getWorksheet('_report');
  const display = workbook.getWorksheet(displaySheet);
  let spec = input.mapping,
    precise = false,
    sample: string | undefined;
  let provenance: WorkbookProvenance = {
    origin: 'XLSX',
    originalSha256: sha256,
    unverifiedUnitPages: [],
    rejectedRows: 0,
  };
  let workbookProvenanceInfo: WorkbookProvenance | undefined;
  if (metadata?.getCell('A1').value === reportFormatId) {
    const raw = metadata.getCell('A3').value;
    if (typeof raw !== 'string') throw new Error('点表缺少数据来源信息。');
    workbookProvenanceInfo = workbookProvenance.parse(JSON.parse(raw));
    const binding = z
      .object({ sheet: z.string(), count: z.number().int().nonnegative() })
      .parse(JSON.parse(String(metadata.getCell('A2').value)));
    // Both generated views represent the same experiment even when the caller
    // selects a subset or different columns. Independent sheets stay independent.
    if (
      !spec ||
      spec.sheet === binding.sheet ||
      spec.sheet === displaySheet ||
      /^原表\d+ 等温线表格报告$/.test(spec.sheet)
    )
      provenance = workbookProvenanceInfo;
  } else if (String(metadata?.getCell('A1').value ?? '').startsWith('auto-agent/isotherm-'))
    throw new Error('工作簿版本不支持，请从原文件重新导出。');
  if (!spec) {
    if (metadata?.getCell('A1').value !== reportFormatId)
      throw new Error('未识别到等温线工作簿格式。请用 read_excel 查看表头，再指定 mapping。');
    const raw = metadata.getCell('A2').value;
    if (typeof raw !== 'string') throw new Error('报告格式描述无效。');
    const schema = z.strictObject({
      sheet: z.string(),
      sample: z.string().optional(),
      gas: isothermSchema.shape.gas,
      temperatureK: isothermSchema.shape.temperatureK,
      uptakeUnit: isothermSchema.shape.uptakeUnit,
      count: z.number().int().min(1).max(4000),
    });
    const m = schema.parse(JSON.parse(raw));
    if (
      (metadata.getCell('A4').value === displaySheet && !display) ||
      (display &&
        (display.rowCount !== m.count + firstDisplayRow - 1 ||
          display.getCell('A6').value !== '相对压力 (P/P0)' ||
          display.getCell('C6').value !== `吸附量 (${m.uptakeUnit})` ||
          display.getCell('F6').value !== '分支' ||
          display.getCell('D2').value !== m.gas ||
          display.getCell('D3').value !== m.temperatureK))
    )
      throw new Error('等温线展示表结构、单位或实验条件已变化，请核对后显式指定 mapping。');
    sample = m.sample;
    precise = true;
    spec = {
      ...m,
      firstRow: 2,
      lastRow: m.count + 1,
      pressureColumn: 'C',
      uptakeColumn: 'D',
      absolutePressureColumn:
        workbook.getWorksheet(m.sheet)?.getCell('H1').value === '绝对压力 (mmHg)' ? 'H' : undefined,
      branch: { column: 'B', adsorption: 'adsorption', desorption: 'desorption' },
    };
  }
  const s = spec,
    sheet = workbook.getWorksheet(s.sheet);
  if (!sheet) throw new Error('等温线工作表不存在。');
  if (s.firstRow > s.lastRow || s.lastRow > sheet.rowCount || s.lastRow - s.firstRow >= 4000)
    throw new Error('数据行范围无效或超过 4000 行。');
  if (
    s.pressureColumn === s.uptakeColumn ||
    (s.absolutePressureColumn !== undefined &&
      [
        s.pressureColumn,
        s.uptakeColumn,
        typeof s.branch === 'string' ? undefined : s.branch.column,
      ].includes(s.absolutePressureColumn)) ||
    (typeof s.branch !== 'string' &&
      (s.branch.adsorption === s.branch.desorption ||
        [s.pressureColumn, s.uptakeColumn].includes(s.branch.column)))
  )
    throw new Error('列映射或分支标记冲突。');
  if (
    precise &&
    (sheet.rowCount !== s.lastRow ||
      sheet.getCell('C1').value !== 'P/P0' ||
      sheet.getCell('D1').value !== `Q (${s.uptakeUnit})` ||
      sheet.getCell('E1').value !== 'P/P0 精度文本' ||
      sheet.getCell('F1').value !== 'Q 精度文本')
  )
    throw new Error('原始点表结构已修改，请核对后显式指定 mapping。');
  const rows = [];
  for (let i = s.firstRow; i <= s.lastRow; i++) {
    const number = (col: string, exact: string) => {
      const key = col + i;
      excelRange(key);
      const v = sheet.getCell(key).value;
      if (typeof v !== 'number' || !Number.isFinite(v))
        throw new Error(`需要数值：${sheet.name}!${key}`);
      if (!precise) return v;
      const text = sheet.getCell(exact + i).value;
      if (typeof text !== 'string' || text.trim() === '' || !Number.isFinite(Number(text)))
        throw new Error(`精度文本无效：${exact}${i}`);
      const n = Number(text);
      if (v !== n && v !== Number(n.toPrecision(15)))
        throw new Error(`数值与精度文本冲突：${sheet.name}!${key}`);
      return n;
    };
    const v = typeof s.branch === 'string' ? s.branch : sheet.getCell(s.branch.column + i).value;
    const branch =
      typeof s.branch === 'string'
        ? s.branch
        : v === s.branch.adsorption
          ? 'adsorption'
          : v === s.branch.desorption
            ? 'desorption'
            : undefined;
    if (!branch) throw new Error(`第 ${i} 行分支未确认。`);
    const pp0 = number(s.pressureColumn, 'E'),
      uptake = number(s.uptakeColumn, 'F');
    if (pp0 < 0 || pp0 > 1.1 || uptake < 0) throw new Error(`第 ${i} 行数据超出等温线范围。`);
    const absolute = s.absolutePressureColumn
      ? sheet.getCell(s.absolutePressureColumn + i).value
      : null;
    if (
      absolute != null &&
      (typeof absolute !== 'number' || !Number.isFinite(absolute) || absolute < 0)
    )
      throw new Error(`第 ${i} 行绝对压力无效。`);
    if (precise && display) {
      const row = i - 2 + firstDisplayRow;
      for (const [col, value] of [
        ['A', pp0],
        ['B', absolute],
        ['C', uptake],
        ['F', branch],
      ] as const) {
        const shown = display.getCell(col + row).value;
        if (col === 'F' && shown === reportLabel(branch)) continue;
        if (
          shown !== value &&
          !(typeof value === 'number' && shown === Number(value.toPrecision(15)))
        )
          throw new Error(
            `等温线展示表与精度点表冲突：${displaySheet}!${col}${row}。请核对并用 mapping 指明采用的表和列。`,
          );
      }
    }
    rows.push({
      row: i,
      branch,
      pp0,
      uptake,
      ...(typeof absolute === 'number' ? { pressureMmHg: absolute } : {}),
    });
  }
  const measuredBranches = {
    adsorption: rows.filter((r) => r.branch === 'adsorption'),
    desorption: rows.filter((r) => r.branch === 'desorption'),
  };
  return {
    sample,
    sampleMetadata: {},
    sha256,
    rows,
    measuredBranches,
    locator: {
      sheet: s.sheet,
      firstRow: s.firstRow,
      lastRow: s.lastRow,
      pressureColumn: s.pressureColumn,
      uptakeColumn: s.uptakeColumn,
      absolutePressureColumn: s.absolutePressureColumn,
      branch: s.branch,
      ...provenance,
      workbookProvenance: workbookProvenanceInfo,
    },
    isotherm: {
      gas: s.gas,
      temperatureK: s.temperatureK,
      uptakeUnit: s.uptakeUnit,
      branches: {
        adsorption: measuredBranches.adsorption
          .filter((r) => r.pp0 > 0)
          .map(({ pp0, uptake, pressureMmHg }) => ({
            pp0,
            uptake,
            ...(pressureMmHg === undefined ? {} : { pressureMmHg }),
          })),
        desorption: measuredBranches.desorption
          .filter((r) => r.pp0 > 0)
          .map(({ pp0, uptake, pressureMmHg }) => ({
            pp0,
            uptake,
            ...(pressureMmHg === undefined ? {} : { pressureMmHg }),
          })),
      },
    },
  };
}
