import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { calculateIsotherm } from '../calculate';
import { fitUptakeUnit } from '../isotherm';
import { reportFormatId, type WorkbookProvenance } from '../workbook-format';
import type { readReport } from '../sources/pdf';

type WorkbookSource = Partial<
  Pick<Awaited<ReturnType<typeof readReport>>, 'hkMetrics' | 'hkPoints' | 'printed'>
> & {
  kind: 'SAM' | 'PDF' | 'XLSX';
  gas?: string;
  temperatureK?: number;
  provenance?: WorkbookProvenance;
  sample?: string;
  sha256: string;
  unit: string;
  points: { branch: string; pp0: number; uptake: number; page?: number; pressureMmHg?: number }[];
  metrics?: { label: string; value: number; unit: string; page: number }[];
  notes?: string[];
  sourcePages?: { page: number; lines: string[] }[];
  supplementNotes?: string[];
};
export async function exportExcel(
  dataDir: string,
  source: WorkbookSource,
  results: Awaited<ReturnType<typeof calculateIsotherm>>,
  signal?: AbortSignal,
) {
  try {
    signal?.throwIfAborted();
    if (
      !source.points.length &&
      !source.metrics?.length &&
      !source.hkMetrics?.length &&
      !source.hkPoints?.length &&
      !source.printed?.tables.length &&
      !source.printed?.formulas.length &&
      !source.printed?.dftSettings.length &&
      !results.length &&
      !source.supplementNotes?.length
    )
      return {
        excelExportError: '没有可导出的数据：未提取到等温线点、概要指标、计算结果或补算说明。',
      };
    const { Workbook }: typeof import('exceljs') = createRequire(import.meta.url)('exceljs');
    const book = new Workbook();
    const summary = book.addWorksheet('报告概要');
    const provenance = source.provenance ?? {
      origin: source.kind,
      originalSha256: source.sha256,
      unverifiedUnitPages: [],
      rejectedRows: 0,
    };
    summary.addRows([
      ['样品', source.sample ?? '未记录'],
      ['数据来源', source.kind],
      ['SHA-256', source.sha256],
      ['最初数据来源', provenance.origin],
      ['原始文件 SHA-256', provenance.originalSha256],
      ...(provenance.unverifiedUnitPages.length
        ? [['单位未确认的原页', provenance.unverifiedUnitPages.join('、')]]
        : []),
      ['原报告排除行数', provenance.rejectedRows],
      ['点数', source.points.length],
      ['点表单位', source.unit],
      ['拟合吸附量与 RMSE 单位', fitUptakeUnit],
      ...(source.notes ?? []).map((note) => ['说明', note]),
      ...(source.supplementNotes ?? []).map((note) => ['补算说明', note]),
    ]);
    if (source.metrics?.length)
      summary.addRows([
        [],
        ['原报告项目', '数值', '单位', '页码'],
        ...source.metrics.map((m) => [m.label, m.value, m.unit, m.page]),
      ]);
    const points = book.addWorksheet(
      source.kind === 'SAM' ? '实测等温线' : source.kind === 'PDF' ? 'PDF提取点' : '导入等温线',
    );
    for (const [i, table] of (source.printed?.tables ?? []).entries()) {
      const sheet = book.addWorksheet(`原表${i + 1} ${table.title}`);
      sheet.addRow([...table.headers, '来源页']);
      // The parsed point sheet is numeric. These are the original printed
      // values: keep trailing zeros, multipage provenance and selection marks.
      table.rows.forEach((row, j) => sheet.addRow([...row, table.rowPages[j]]));
    }
    const printed = source.printed;
    if (source.sourcePages) {
      const sheet = book.addWorksheet('原页文字');
      sheet.addRow(['来源页', '提取行', '原文（不含图像）']);
      for (const { page, lines } of source.sourcePages)
        lines.forEach((line, i) => sheet.addRow([page, i + 1, line]));
    }
    if (printed && (printed.formulas.length || printed.dftSettings.length)) {
      const sheet = book.addWorksheet('原报告方法与参数');
      sheet.addRow(['方法', '原文', '来源页']);
      for (const f of printed.formulas) sheet.addRow([f.method, f.text, f.page]);
      for (const f of printed.dftSettings) sheet.addRow(['DFT', f.text, f.page]);
    }
    {
      const meta = book.addWorksheet('_report', { state: 'hidden' });
      meta.getCell('A1').value = reportFormatId;
      meta.getCell('A3').value = JSON.stringify(provenance);
      meta.getCell('A2').value = JSON.stringify({
        sheet: points.name,
        count: source.points.length,
        sample: source.sample,
        gas: source.gas,
        temperatureK: source.temperatureK,
        uptakeUnit: source.unit,
      });
    }
    if (source.hkMetrics?.length || source.hkPoints?.length) {
      const hk = book.addWorksheet('HK 原报告');
      hk.addRows([
        ['指标', '数值', '单位', '来源页'],
        ...(source.hkMetrics ?? []).map((m) => [m.label, m.value, m.unit, m.page]),
      ]);
      if (source.hkPoints?.length)
        hk.addRows([
          [],
          [
            'P/P0',
            '孔宽',
            '孔宽单位',
            '累计孔容',
            '累计孔容单位',
            '微分孔容',
            '微分孔容单位',
            '来源页',
          ],
          ...source.hkPoints.map((p) => [
            p.pp0,
            p.width,
            p.widthUnit,
            p.cumulativeVolume,
            p.volumeUnit,
            p.differentialVolume,
            p.differentialUnit,
            p.page,
          ]),
        ]);
    }
    points.addRow([
      '序号',
      '分支',
      'P/P0',
      `Q (${source.unit})`,
      'P/P0 精度文本',
      'Q 精度文本',
      '来源页',
      ...(source.points.some((p) => p.pressureMmHg !== undefined) ? ['绝对压力 (mmHg)'] : []),
    ]);
    for (const [i, p] of source.points.entries())
      points.addRow([
        i + 1,
        p.branch,
        p.pp0,
        p.uptake,
        String(p.pp0),
        String(p.uptake),
        p.page,
        ...(p.pressureMmHg === undefined ? [] : [p.pressureMmHg]),
      ]);
    if (results.length) {
      const fits = book.addWorksheet('计算结果');
      fits.addRow([
        '方法',
        '模型核',
        '分支',
        '状态',
        '拟合点数',
        `RMSE (${fitUptakeUnit})`,
        'λ',
        '比表面积 (m²/g)',
        '总孔容 (cm³/g)',
      ]);
      const dist = results.some((r) => r.model === 'NLDFT' && !r.error)
        ? book.addWorksheet('DFT孔径分布')
        : undefined;
      dist?.addRow([
        '模型核',
        '分支',
        'λ',
        '孔宽 (Å)',
        '孔容 (cm³/g)',
        '累计孔容 (cm³/g)',
        '收敛状态／用途',
      ]);
      for (const r of results) {
        if (r.error !== undefined) {
          fits.addRow([r.model, 'modelId' in r ? r.modelId : null, r.branch, r.error]);
          continue;
        }
        if (r.model === 'Langmuir' || r.model === 't-Plot') {
          fits.addRow([
            r.model,
            null,
            r.branch,
            r.warnings.length ? '见模型说明' : '已计算',
            r.fitPointCount,
            null,
            null,
            r.model === 'Langmuir' ? r.areaM2G : null,
            null,
          ]);
          const s = book.addWorksheet(`${r.model} 复算`);
          s.addRows([
            ['拟合项目', '数值'],
            ['斜率', r.slope],
            ['截距', r.intercept],
            ['R²', r.rSquared],
            [
              '采用区间',
              `${r.selectedWindow.join(' – ')} ${r.model === 'Langmuir' ? 'P/P0' : 'Å'}`,
            ],
            ...(r.model === 'Langmuir'
              ? [
                  ['Qm (cm³ STP/g)', r.qm],
                  ['b (1/mmHg)', r.bPerMmHg],
                  ['面积 (m²/g)', r.areaM2G],
                ]
              : [
                  ['厚度曲线', r.thickness],
                  ['外表面积 (m²/g)', r.externalAreaM2G],
                  ['微孔体积 (cm³/g)', r.microporeVolumeCm3G],
                  ['微孔面积 (m²/g)', r.microporeAreaM2G],
                ]),
            ...r.warnings.map((w) => ['说明', w]),
            [],
            [
              'P/P0',
              r.model === 'Langmuir' ? 'p (mmHg)' : 't (Å)',
              r.model === 'Langmuir' ? 'p/Q (mmHg·g/cm³ STP)' : 'Q (cm³ STP/g)',
              '拟合值',
            ],
            ...r.fitRows.map((p) => [p.pp0, p.x, p.y, p.fitted]),
          ]);
        } else if (r.model === 'NLDFT') {
          fits.addRow([
            r.model,
            r.kernel.modelId,
            r.branch,
            r.converged ? '已收敛' : '未收敛',
            r.fitPointCount,
            r.rmse,
            r.lambda,
            null,
            r.totalPoreVolumeCm3G,
          ]);
          for (const bin of r.distribution)
            dist?.addRow([
              r.kernel.modelId,
              r.branch,
              r.lambda,
              bin.widthAngstrom,
              bin.poreVolumeCm3G,
              bin.cumulativeCm3G,
              r.converged ? '已收敛' : '未收敛：仅供诊断，不用于模型推荐',
            ]);
        } else
          fits.addRow([
            r.model,
            null,
            r.branch,
            r.model === 'BET' ? r.status : '已计算',
            r.fitPointCount,
            null,
            null,
            r.model === 'BET' ? r.areaM2G : null,
            r.model === 'BJH' ? r.totalPoreVolumeCm3G : null,
          ]);
      }
    }
    for (const sheet of book.worksheets) {
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.getRow(1).font = { bold: true };
      sheet.columns.forEach((col, i) => {
        col.width = sheet === summary && i === 1 ? 70 : 24;
      });
    }
    const bytes = await book.xlsx.writeBuffer();
    signal?.throwIfAborted();
    const dir = join(dataDir, 'workspace', 'report');
    await mkdir(dir, { recursive: true });
    const path = join(dir, `adsorption-report-${randomUUID()}.xlsx`);
    await writeFile(path, Buffer.from(bytes), { flag: 'wx' });
    return { reportExcel: path };
  } catch (error) {
    signal?.throwIfAborted();
    return { excelExportError: error instanceof Error ? error.message : 'Excel 导出失败。' };
  }
}
