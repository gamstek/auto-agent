import type { SectionPage } from './pdf';
import { pressureUnits } from './pressure-units';

export type PrintedTable = {
  kind: 'bet' | 'tplot' | 'bjh' | 'isotherm' | 'langmuir' | 'dft-fit' | 'dft-bins';
  title: string;
  headers: string[];
  rows: string[][];
  pages: number[];
  rowPages: number[];
};
const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const triple = new RegExp(`^(${number})\\s+(${number})\\s+(${number})(?:\\s+([*＊]))?$`);
const bin = new RegExp(`^(${number})\\s*[-–]\\s*(${number})` + `\\s+(${number})`.repeat(5) + '$');
const isotherm = new RegExp(
  `^(${number})\\s+(${number})\\s+(${number})\\s+(\\d+:[0-5]\\d)\\s+(${number})$`,
);
const baseline = new RegExp(`^(\\d+:[0-5]\\d)\\s+(${number})$`);

/** Transcribe only identified instrument columns. Never select fit points from a guessed range. */
export function readPrintedTables(pages: SectionPage[]) {
  const tables: PrintedTable[] = [];
  const formulas: { page: number; method: string; text: string }[] = [];
  const dftSettings: { page: number; text: string }[] = [];
  for (const { page, lines } of pages) {
    const text = lines.join(' ').normalize('NFC');
    const method = /BJH\s*(吸附|脱附)孔径分布报告/.exec(text);
    if (/DFT\s*孔径报告/.test(text))
      for (const l of lines)
        if (/^(模型|方法|拟合标准差|孔中体积|孔内总)/.test(l.trim()))
          dftSettings.push({ page, text: l.trim() });
    const section = method
      ? `BJH ${method[1]}`
      : /t\s*-\s*Plot\s*报告/i.test(text)
        ? 't-Plot'
        : undefined;
    if (section)
      for (const l of lines)
        if (/^\s*(?:t\s*=|log\(p\/p°\)\s*=|厚度(?:方程|范围)\s*[：:])/.test(l))
          formulas.push({ page, method: section, text: l.trim().normalize('NFC') });
    // Match repeated column headers too: continuation pages may omit the section heading.
    const start = lines.findIndex(
      (l) =>
        /1\s*\/\s*\[Q\s*\(/i.test(l) ||
        /统计.*吸附量.*合适/.test(l) ||
        /平均孔宽.*增量孔体积.*累积孔体积/.test(l) ||
        /相对.*绝对.*吸附量.*耗时/.test(l) ||
        /吸附量.*p\s*\/\s*Q\s*\(/i.test(l) ||
        /实验吸附量.*拟合的吸附量.*残差/.test(l) ||
        /孔宽.*累积孔体积.*增量孔体积.*累积孔面积/.test(l),
    );
    if (start < 0) continue;
    const head = lines
      .slice(start, start + 4)
      .join(' ')
      .normalize('NFC')
      .replace(/\s/g, '');
    const lengthUnit = /[（(](Å|nm)[)）]/.exec(head)?.[1];
    const qUnit = /mmol\/g/i.test(head)
      ? 'mmol/g'
      : /cm[³3](?:\/gSTP|\(STP\)\/g)/i.test(head)
        ? 'cm³(STP)/g'
        : undefined;
    let kind: PrintedTable['kind'];
    let title: string;
    let headers: string[];
    let rows: string[][] = [];
    if (/吸附量.*p\/Q\(/i.test(head) && qUnit === 'cm³(STP)/g' && /mmHg/i.test(head)) {
      kind = 'langmuir';
      title = 'Langmuir 原报告数据';
      headers = ['压力 (mmHg)', `吸附量 (${qUnit})`, 'p/Q (mmHg·g/cm³ STP)'];
      for (const l of lines.slice(start + 1)) {
        const m = triple.exec(l.trim());
        if (m) rows.push(m.slice(1, 4));
      }
    } else if (
      (/实验吸附量.*拟合的吸附量/.test(head) && qUnit) ||
      (/孔宽.*累积孔体积.*增量孔体积.*累积孔面积/.test(head) && lengthUnit)
    ) {
      kind = /实验吸附量/.test(head) ? 'dft-fit' : 'dft-bins';
      title = kind === 'dft-fit' ? 'DFT 实验与拟合等温线' : 'DFT 孔径分布';
      headers =
        kind === 'dft-fit'
          ? [
              'P/P0',
              `实验吸附量 (${qUnit})`,
              `拟合吸附量 (${qUnit})`,
              `绝对残差 (${qUnit})`,
              '相对残差',
            ]
          : [
              `孔宽 (${lengthUnit})`,
              '累计孔体积 (cm³/g)',
              '增量孔体积 (cm³/g)',
              '累计孔面积 (m²/g)',
              '增量孔面积 (m²/g)',
            ];
      const five = new RegExp(`^(${number})` + `\\s+(${number})`.repeat(4) + '$');
      for (const l of lines.slice(start + 1)) {
        const m = five.exec(l.trim());
        if (m) rows.push(m.slice(1));
      }
    } else if (/平均孔宽/.test(head) && method && lengthUnit) {
      kind = 'bjh';
      title = `BJH ${method[1]}孔径分布（原报告）`;
      headers = [
        `孔宽范围 (${lengthUnit})`,
        `平均孔宽 (${lengthUnit})`,
        '增量孔体积 (cm³/g)',
        '累计孔体积 (cm³/g)',
        '增量孔面积 (m²/g)',
        '累计孔面积 (m²/g)',
      ];
      if (!/cm[³3]\/g/.test(head) || !/m[²2]\/g/.test(head)) continue;
      for (const l of lines.slice(start + 1)) {
        const m = bin.exec(l.trim());
        if (m) rows.push([`${m[1]} – ${m[2]}`, ...m.slice(3)]);
      }
    } else if (/统计.*吸附量.*合适/.test(head) && lengthUnit && qUnit) {
      kind = 'tplot';
      title = 't-Plot 报告数据';
      headers = ['相对压力 (P/P0)', `统计厚度 (${lengthUnit})`, `吸附量 (${qUnit})`, '合适的'];
      for (const l of lines.slice(start + 1)) {
        const m = triple.exec(l.trim());
        if (m) rows.push([m[1], m[2], m[3], m[4] ? '*' : '']);
      }
    } else if (/1\/\[Q\(/i.test(head) && qUnit) {
      kind = 'bet';
      title = 'BET 原报告数据';
      headers = ['相对压力 (P/P0)', `吸附量 (${qUnit})`, '1/[Q(P0/P−1)]'];
      for (const l of lines.slice(start + 1)) {
        const m = triple.exec(l.trim());
        if (m) rows.push(m.slice(1, 4));
      }
    } else if (/耗时/.test(head) && qUnit) {
      const { absolute, saturation } = pressureUnits(lines.slice(start, start + 4));
      kind = 'isotherm';
      title = '等温线表格报告';
      headers = [
        '相对压力 (P/P0)',
        `绝对压力 (${absolute ?? '单位未确认'})`,
        `吸附量 (${qUnit})`,
        '耗时 (h:min)',
        `饱和压力 (${saturation ?? '单位未确认'})`,
      ];
      for (const l of lines.slice(start + 1)) {
        const m = isotherm.exec(l.trim());
        if (m) rows.push(m.slice(1));
        else {
          const b = baseline.exec(l.trim());
          if (b) rows.push(['', '', '', b[1], b[2]]);
        }
      }
    } else continue;
    if (!rows.length) continue;
    const last = tables.at(-1);
    if (
      last?.title === title &&
      last.pages.at(-1) === page - 1 &&
      last.headers.join('|') === headers.join('|')
    ) {
      last.pages.push(page);
      last.rows.push(...rows);
      last.rowPages.push(...rows.map(() => page));
    } else
      tables.push({ kind, title, headers, rows, pages: [page], rowPages: rows.map(() => page) });
  }
  // Preserve significant digits printed by the instrument; pad display columns
  // uniformly rather than re-rounding values (especially at very low P/P0).
  for (const table of tables.filter((t) => t.kind === 'isotherm'))
    for (const [col, min] of [
      [0, 9],
      [1, 6],
      [2, 4],
      [4, 6],
    ]) {
      const cells = table.rows.map((r) => r[col]).filter(Boolean);
      if (!cells.every((s) => /^[+-]?\d+(?:\.\d+)?$/.test(s))) continue;
      const digits = Math.max(min, ...cells.map((s) => s.split('.')[1]?.length ?? 0));
      for (const row of table.rows)
        if (row[col]) {
          const [whole, frac = ''] = row[col].split('.');
          row[col] = whole + '.' + frac.padEnd(digits, '0');
        }
    }
  return { tables, formulas, dftSettings };
}
