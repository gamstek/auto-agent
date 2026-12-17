import { readPdfPages } from '../../documents/pdf';
import { stpVolumePerMmol, type Branch, type Point } from '../isotherm';
import { readPrintedTables, type PrintedTable } from './printed-tables';
import { pressureUnits } from './pressure-units';

// Only transfer the selection, never the transformed columns or reported fits.
function markPrintedSelections(points: ReportPoint[], tables: PrintedTable[]) {
  for (const method of ['bet', 'langmuir', 'tplot'] as const) {
    const matching = tables.filter((t) => t.kind === method);
    if (matching.length !== 1) continue;
    const table = matching[0];
    const qIndex = method === 'tplot' ? 2 : 1;
    const scale = table.headers[qIndex].includes('mmol/g') ? stpVolumePerMmol : 1;
    const selected = new Map<ReportPoint, number>();
    let valid = true;
    for (const [i, row] of table.rows.entries()) {
      if (method === 'tplot' && !row[3]) continue;
      const hits = points.filter((p) => {
        const x = method === 'langmuir' ? p.pressureMmHg : p.pp0;
        return (
          x !== undefined &&
          Math.abs(x - Number(row[0])) <= (method === 'langmuir' ? 1e-6 : 1e-9) &&
          Math.abs(p.uptake / scale - Number(row[qIndex])) <= 0.00011
        );
      });
      if (hits.length !== 1 || selected.has(hits[0])) {
        valid = false;
        break;
      }
      selected.set(hits[0], table.rowPages[i]);
    }
    if (valid) for (const [point, page] of selected) (point.reportUse ??= {})[method] = page;
  }
}

export function confirmBranchSplit(report: ReturnType<typeof parseReportPages>, count: number) {
  if (!Number.isInteger(count) || count < 0 || count > report.points.length)
    throw new Error('吸附点数超出等温线数据点范围。');
  for (const point of report.points) delete point.reportUse;
  report.branches.adsorption = report.points.slice(0, count);
  report.branches.desorption = report.points.slice(count);
  markPrintedSelections(report.branches.adsorption, report.printed.tables);
}

export type ReportPoint = Point & {
  saturationMmHg?: number;
  elapsed: string;
  page: number;
};
export type SectionPage = { page: number; lines: string[] };
type ModelSection = {
  model: 'bet' | 'bjh_adsorption' | 'bjh_desorption' | 'nldft';
  page: number;
  heading: string;
};

export async function readReport(path: string, signal?: AbortSignal) {
  const { pages, sha256 } = await readPdfPages(path, signal);
  return { ...parseReportPages(pages), sourcePages: pages, sha256 };
}

const numeric = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
const hkHeading = /Horvath[\s‐‑–-]*Kawazoe\s*报告/i;
// Keep the manufacturer's length unit with the value, including thresholds
// embedded in labels. NFC unifies Å and A + combining ring with Å.
const scalar = new RegExp(
  `^(.+?)\\s*[：:]\\s*(${numeric})\\s*(m[²2]\\s*\\/\\s*g|cm[³3]\\s*\\/\\s*g|Å|nm)\\s*$`,
);
function metricsOnPage({ page, lines }: SectionPage) {
  return lines.flatMap((raw, i) => {
    const match = scalar.exec(raw.normalize('NFC').trim());
    if (!match || !Number.isFinite(Number(match[2]))) return [];
    const prefix =
      /^(?:\(\s*孔径\s*[<≤]|在\s*\d)/.test(match[1]) && i > 0
        ? lines[i - 1].normalize('NFC') + ' '
        : '';
    return [
      {
        page,
        label: prefix + match[1].trim(),
        value: Number(match[2]),
        unit: match[3].replace(/\s/g, ''),
      },
    ];
  });
}
const tableRow = new RegExp(
  `^(${numeric})\\s+(${numeric})\\s+(${numeric})\\s+(\\d+:\\d{2})\\s+(${numeric})$`,
);
const ownHeader = /^P\/P0\s+P\s*\(mmHg\)\s+Q\s*\(.+\).*Psat\s*\(mmHg\)/i;
const originalHeader = /相对压力.*绝对压力.*吸附量.*耗时.*饱和压力/;
const ownRow = new RegExp(
  `^(${numeric})\\s+(${numeric}|[-—])\\s+(${numeric})\\s+(\\d+:\\d{2}|[-—])\\s+(${numeric}|[-—])$`,
);
const field = (text: string, name: string) =>
  new RegExp(`${name}\\s*[：:]\\s*(.+)`).exec(text)?.[1]?.trim();

function uptakeUnitScale(headers: string[]) {
  const header = headers.join(' ').replace(/\s+/g, '').normalize('NFKC');
  if (/cm3\/gSTP|cm3\(STP\)\/g|cm3STP\/g/i.test(header)) return 1;
  if (/mmol\/g/i.test(header)) return stpVolumePerMmol;
  return null;
}

export function parseReportPages(pages: SectionPage[]) {
  const text = (pages[0]?.lines ?? []).join('\n');
  const ownReport =
    /等温线分析报告|吸附原报告整理版|吸附补充分析报告|Isotherm Analysis Report|Adsorption (?:Source Report Extract|Supplementary Analysis Report)/.test(
      text,
    ) && pages.some((p) => p.lines.some((l) => /SHA-256:/.test(l)));
  if (!/SiCOPE/i.test(text) && !ownReport) throw new Error('未识别到带文本层的吸附报告。');
  const ownName = ownReport
    ? /^(?:样品名称|Sample) (.+?) (?:吸附量单位|Uptake unit) /m.exec(text)?.[1]
    : undefined;
  const ownConditions = ownReport
    ? /^(?:样品质量|Mass) (\S+) g (?:实验气体|Gas) (\S+)/m.exec(text)
    : null;
  const ownTime = ownReport
    ? /^(?:分析时间|Measurement) (.+?) (?:浴温|Temperature) (\S+) K/m.exec(text)
    : null;
  const counts = ownReport
    ? /^(?:吸附点数|Adsorption(?: points)?) (\d+) (?:脱附点数|Desorption(?: points)?) (\d+)/m.exec(
        text,
      )
    : null;
  const sam = /文件路径\s*[：:]\s*([^\n]+?(?:\n[^\n]+?)?\.SAM)\b/i
    .exec(text)?.[1]
    ?.replace(/\n\s*/g, '');
  const temperatureC = /测试温度\s*[：:]\s*(-?[\d.]+)\s*℃/.exec(text)?.[1];
  const mass = /样品质量\s*[：:]\s*([\d.]+)\s*g/.exec(text)?.[1];
  const gas = (ownConditions?.[2] ?? /测试气体\s*[：:]\s*(\S+)/.exec(text)?.[1])
    ?.normalize('NFKC')
    .toUpperCase();
  const summary = pages.filter(
    ({ lines }) =>
      !lines.some((line) => /等温线表格报告/.test(line) || hkHeading.test(line)) &&
      lines.some((line) => /概要报告|^(孔体积|孔径)(?:\s+\1)*$/.test(line.trim())),
  );
  const summaryMetrics = summary.flatMap(metricsOnPage);
  const hkPages = pages.filter(({ lines }) => lines.some((line) => hkHeading.test(line)));
  const hkMetrics = hkPages.flatMap(metricsOnPage);
  const hkPoints = hkPages.flatMap(({ lines, page }) => {
    const headerIndex = lines.findIndex((line) => /孔宽.*累积孔体积.*微分/.test(line));
    if (headerIndex < 0) return [];
    const header = lines
      .slice(headerIndex, headerIndex + 3)
      .join(' ')
      .normalize('NFC')
      .replace(/\s/g, '');
    const widthUnit = /孔宽[（(](Å|nm)[)）]/.exec(header)?.[1];
    const differentialUnit = /[（(](cm[³3]\/g[·⋅/](?:Å|nm))[)）]/.exec(header)?.[1];
    if (!widthUnit || !differentialUnit || !/[（(]cm[³3]\/g[)）]/.test(header)) return [];
    return lines.slice(headerIndex + 1).flatMap((line) => {
      const cols = line.trim().split(/\s+/);
      if (
        cols.length !== 6 ||
        !cols.every((x) => new RegExp(`^${numeric}$`).test(x) && Number.isFinite(Number(x)))
      )
        return [];
      return [
        {
          page,
          smoothed: header.includes('平滑微分'),
          pressureMmHg: Number(cols[0]),
          uptake: Number(cols[2]),
          pp0: Number(cols[1]),
          width: Number(cols[3]),
          widthUnit,
          cumulativeVolume: Number(cols[4]),
          volumeUnit: 'cm³/g',
          differentialVolume: Number(cols[5]),
          differentialUnit,
        },
      ];
    });
  });
  const points: ReportPoint[] = [];
  const unverifiedUnitPages: number[] = [];
  let rejectedRows = 0;
  for (const { lines, page } of pages) {
    if (ownReport) {
      const header = lines.findIndex((l) => ownHeader.test(l) || originalHeader.test(l));
      if (header < 0) continue;
      const scale = uptakeUnitScale([lines[header]]);
      if (!scale) {
        unverifiedUnitPages.push(page);
        continue;
      }
      const { pScale, p0Scale } = ownHeader.test(lines[header])
        ? { pScale: 1, p0Scale: 1 }
        : pressureUnits([lines[header]]);
      for (const line of lines.slice(header + 1)) {
        if (/^\d+:\d{2}\s+\S+$/.test(line)) continue;
        const row = ownRow.exec(line);
        if (!row) break;
        const [, relative, absolute, q, elapsed, sat] = row;
        const pp0 = Number(relative),
          uptake = Number(q) * scale;
        if (!Number.isFinite(pp0) || !Number.isFinite(uptake))
          throw new Error(`第 ${page} 页的等温线数据无效。`);
        points.push({
          pp0,
          uptake,
          elapsed,
          page,
          ...(pScale && Number.isFinite(+absolute) && { pressureMmHg: +absolute * pScale }),
          ...(p0Scale && Number.isFinite(+sat) && { saturationMmHg: +sat * p0Scale }),
        });
      }
      continue;
    }
    if (!lines.some((line) => /等温线表格报告/.test(line))) continue;
    const firstRow = lines.findIndex((line) => tableRow.test(line));
    const headers = lines.slice(0, firstRow < 0 ? lines.length : firstRow);
    const scale = uptakeUnitScale(headers);
    const { pScale, p0Scale } = pressureUnits(headers);
    if (firstRow >= 0 && scale === null) unverifiedUnitPages.push(page);
    for (const line of lines) {
      const row = tableRow.exec(line);
      if (!row) {
        if (/\d+:\d{2}\s+[\d.]+$/.test(line)) rejectedRows++;
        continue;
      }
      const [, pp0, pressure, uptake, elapsed, saturation] = row;
      const values = [pp0, pressure, uptake, saturation].map(Number);
      if (
        scale === null ||
        values.some((n) => !Number.isFinite(n)) ||
        values[0] <= 0 ||
        values[1] <= 0 ||
        values[3] <= 0 ||
        (pScale &&
          p0Scale &&
          Math.abs(values[0] - (values[1] * pScale) / (values[3] * p0Scale)) >
            Math.max(3e-7, 3e-6 * values[0]))
      ) {
        rejectedRows++;
        continue;
      }
      points.push({
        pp0: values[0],
        ...(pScale && { pressureMmHg: values[1] * pScale }),
        uptake: values[2] * scale,
        elapsed,
        ...(p0Scale && { saturationMmHg: values[3] * p0Scale }),
        page,
      });
    }
  }
  const declared = counts ? Number(counts[1]) + Number(counts[2]) : 0;
  if (declared && declared !== points.length)
    throw new Error(
      `等温线点数不符：报告标明 ${declared} 点，实际读取 ${points.length} 点，请核对原表。`,
    );
  const peak = points.reduce((index, p, i) => (p.pp0 > points[index].pp0 ? i : index), 0);
  const printed = readPrintedTables(pages);
  const split = counts && declared ? Number(counts[1]) : peak + 1;
  const before = points.slice(0, split);
  const after = points.slice(split);
  const mentionsBranch = (label: string) =>
    pages.some(({ lines }) =>
      lines.some((line) =>
        new RegExp(`[:：]\\s*${label}(?=\\s|$)|^${label}(?:支|分支)?$`).test(line.trim()),
      ),
    );
  const hasAdsorption = mentionsBranch('吸附');
  const hasDesorption = mentionsBranch('脱附');
  const desorptionOnly =
    hasDesorption &&
    !hasAdsorption &&
    peak === 0 &&
    points.length > 1 &&
    points.every((point, i) => i === 0 || point.pp0 <= points[i - 1].pp0);
  const falling =
    hasAdsorption === hasDesorption &&
    peak > 0 &&
    after.length >= 3 &&
    after.every((p, i) => p.pp0 < (after[i - 1] ?? points[peak]).pp0) &&
    after[0].pp0 - after.at(-1)!.pp0 > 0.05 &&
    points[peak].pp0 > 0.5;
  const ambiguous =
    !declared &&
    points.length > 0 &&
    !desorptionOnly &&
    !falling &&
    (hasDesorption || after.length > 0);
  if (!ambiguous && !desorptionOnly) markPrintedSelections(before, printed.tables);
  return {
    sample: {
      name: ownName ?? field(text, '样品名称'),
      sam,
      port: /分析口\s*(\d+)/.exec(text)?.[1],
      gas: gas === '-' ? undefined : gas,
      massG:
        ownConditions && Number.isFinite(+ownConditions[1])
          ? +ownConditions[1]
          : mass === undefined
            ? undefined
            : Number(mass),
      completedAt:
        (ownTime && ownTime[1] !== '-' ? ownTime[1] : undefined) ??
        /完成时间\s*[：:]\s*(\d{4}\/\d{1,2}\/\d{1,2}\s+\d{2}:\d{2}:\d{2})/.exec(text)?.[1],
      temperatureK:
        ownTime && Number.isFinite(+ownTime[2])
          ? +ownTime[2]
          : temperatureC === undefined
            ? undefined
            : Math.round((Number(temperatureC) + 273.15) * 1000) / 1000,
    },
    summaryMetrics,
    reportedErrors: pages.flatMap(({ page, lines }) =>
      lines.flatMap((line) => {
        const match = /(?:错误码|报错码|错误代码|error\s*code)\s*[:：=]?\s*\b(600\d{2})\b/i.exec(
          line,
        );
        return match ? [{ page, code: match[1] }] : [];
      }),
    ),
    printed,
    hkMetrics,
    hkSettings: hkPages.flatMap(({ lines, page }) =>
      lines
        .filter((line) =>
          /孔结构|平滑微分|相对压力范围|色散常数|分散常数|转换因子|相互作用参数|样品密度|吸附质密度|Cheng.Yang/.test(
            line,
          ),
        )
        .map((text) => ({ page, text })),
    ),
    hkPoints,
    modelSections: pages.flatMap(({ page, lines }) =>
      lines.flatMap<ModelSection>((line) => {
        const heading = line.trim();
        if (/^(?:DFT|NLDFT|QSDFT|Q-NLDFT)\b.*(?:报告|分布|report|distribution|PSD)/i.test(heading))
          return [{ model: 'nldft' as const, page, heading }];
        if (/^BJH\b.*(?:报告|分布|report|distribution|PSD)/i.test(heading)) {
          if (/脱附|desorption/i.test(heading))
            return [{ model: 'bjh_desorption' as const, page, heading }];
          if (/吸附|\badsorption\b/i.test(heading))
            return [{ model: 'bjh_adsorption' as const, page, heading }];
        }
        if (/^BET\b.*(?:报告|report)/i.test(heading))
          return [{ model: 'bet' as const, page, heading }];
        return [];
      }),
    ),
    points,
    branches: {
      adsorption: ambiguous || desorptionOnly ? [] : before,
      desorption: declared ? after : desorptionOnly ? points : falling ? after : [],
    } satisfies Record<Branch, ReportPoint[]>,
    branchSource: declared
      ? 'report-counts'
      : desorptionOnly
        ? 'labeled-desorption'
        : ambiguous
          ? 'unknown'
          : falling
            ? 'sustained-pressure-reversal'
            : 'no-desorption-detected',
    rejectedRows,
    unverifiedUnitPages,
  };
}
