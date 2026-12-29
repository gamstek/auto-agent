import { reportPath } from './report-name';
import { langmuirSelection } from './langmuir';
import { microporeTable } from './micropores';
import { bjhTable, presentedBands } from './pore-tables';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { calculateIsotherm } from '../calculate';
import { fitUptakeUnit } from '../isotherm';
import { displaySheet, reportFormatId, type WorkbookProvenance } from '../workbook-format';
import type { readReport } from '../sources/pdf';
import type { CitationReport } from '../citations';
import { drawIsotherm } from './isotherm-plot';
import { reportLabel } from '../display';
import type { Worksheet } from 'exceljs';

type WorkbookSource = Partial<
  Pick<Awaited<ReturnType<typeof readReport>>, 'hkMetrics' | 'hkPoints' | 'printed'>
> & {
  kind: 'SAM' | 'PDF' | 'XLSX';
  gas?: string;
  temperatureK?: number;
  provenance?: WorkbookProvenance;
  sample?: string;
  massG?: number;
  completedAt?: string;
  citations?: CitationReport;
  sha256: string;
  unit: string;
  points: {
    branch: string;
    pp0: number;
    uptake: number;
    page?: number;
    pressureMmHg?: number;
    elapsed?: string;
    saturationMmHg?: number;
  }[];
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
        excelExportError: '没有可导出的数据：未提取到等温线点、概要指标、分析结果或分析说明。',
      };
    const { Workbook }: typeof import('exceljs') = createRequire(import.meta.url)('exceljs');
    const book = new Workbook();
    const summary = book.addWorksheet('概要报告');
    function heading(sheet: Worksheet, label: string) {
      sheet.mergeCells('A1:E1');
      sheet.getCell('A1').value = label;
      sheet.getRow(1).height = 30;
      sheet.addRows([
        ['样品名称', source.sample, '吸附质', source.gas],
        ['样品质量 (g)', source.massG, '测试温度 (K)', source.temperatureK],
        ['完成时间', source.completedAt],
        [],
      ]);
    }
    heading(summary, '概要报告');
    if (source.citations) {
      summary.addRow(['模型与参数建议', '适用依据', '引用']);
      for (const item of source.citations.conclusions) {
        const row = summary.addRow([item.decision, item.basis]);
        // Excel hyperlinks are per cell, so each marker gets its own target.
        Array.from(item.markers.matchAll(/\[(\d+)\]/g)).forEach(([text, id], index) => {
          const cell = row.getCell(index + 3);
          cell.value = {
            formula: `HYPERLINK("#'证据来源'!A${Number(id) + 1}","${text}")`,
            result: text,
          };
          cell.font = { color: { argb: 'FF145D9C' }, underline: true };
        });
        row.alignment = { vertical: 'top', wrapText: true };
        row.height = Math.min(
          400,
          20 * Math.max(2, Math.ceil(item.decision.length / 15), Math.ceil(item.basis.length / 30)),
        );
      }
    }
    if (results.length) {
      summary.addRow(['分析结果概要', '数值', '单位', '方法 / 分支']);
      for (const r of results) {
        if (r.error !== undefined) {
          summary.addRow([r.model, r.error]);
          continue;
        }
        if (r.model === 'BET' || r.model === 'Langmuir') {
          summary.addRow([`${r.model} 比表面积`, r.areaM2G, 'm²/g', reportLabel(r.branch)]);
          if (r.model === 'Langmuir')
            summary.addRow([
              'Langmuir 说明',
              '微孔材料：微孔孔容折算的表观单层参考值，不可替代 BET 比表面积',
            ]);
          if (r.model === 'BET' && r.singlePoint)
            summary.addRow([
              '单点 BET 比表面积',
              r.singlePoint.areaM2G,
              'm²/g',
              `目标 ${r.singlePoint.targetPP0 ?? '-'} / 实测 ${r.singlePoint.measuredPP0}`,
            ]);
          if (r.model === 'BET' && r.parameters.useReportPoints)
            summary.addRow([
              '沿用原报告选点',
              `${r.fitPointCount} 点，P/P₀ ${r.parameters.minPP0}–${r.parameters.maxPP0}`,
            ]);
        } else if (r.model === 'HK')
          summary.addRows([
            [
              'HK 中值孔径',
              r.medianAngstrom ??
                (r.medianUpperBoundAngstrom
                  ? `≤ ${r.medianUpperBoundAngstrom.toFixed(4)}`
                  : '无法确定'),
              'Å',
              'HK',
            ],
            ['HK 累计孔容', r.totalPoreVolumeCm3G, 'cm³/g', 'HK'],
          ]);
        else if (r.model === 'DR' || r.model === 'DA')
          summary.addRow([`${r.model} 微孔体积`, r.microporeVolumeCm3G, 'cm³/g', r.model]);
        else if (r.model === 't-Plot')
          summary.addRows([
            ['外表面积', r.externalAreaM2G, 'm²/g', r.model],
            ['微孔面积', r.microporeAreaM2G, 'm²/g', r.model],
            ['截距折算孔容', r.microporeVolumeCm3G, 'cm³/g', r.model],
            ['实际相对压力范围', r.actualPressureRange?.join(' – '), 'P/P0', r.model],
          ]);
        else {
          const label =
            r.model === 'NLDFT'
              ? `${r.kernel.modelId} / ${reportLabel(r.branch)}`
              : reportLabel(r.branch);
          summary.addRow([`${r.model} 累计孔容`, r.totalPoreVolumeCm3G, 'cm³/g', label]);
          if (r.model === 'NLDFT' && r.diagnostics) {
            const d = r.diagnostics;
            summary.addRows([
              ['模型名称', r.kernel.label, null, label],
              [
                '数值对照范围',
                r.pointSelection === 'opt'
                  ? 'SiCOPE 单线 OPT 合成数据对照通过'
                  : '实测点模式未做厂家对照',
                null,
                label,
              ],
              ...(r.pointSelection === 'opt' && r.kernel.areaConvention === 'G12-transition-only'
                ? [
                    [
                      '面积换算',
                      '沿用 SiCOPE 切换规则，部分孔段系数与核文件标注不同。',
                      null,
                      label,
                    ],
                  ]
                : []),
              ...(r.kernel.repeatedWidthAngstrom
                ? [['保留重复孔宽', r.kernel.repeatedWidthAngstrom, 'Å', label]]
                : []),
              ['核孔宽范围', r.kernel.poreWidthRangeAngstrom.join(' – '), 'Å', label],
              ['输出网格范围', d.distributionRangeNm.join(' – '), 'nm', label],
              ['压力支持范围', d.coverage?.join(' – ') ?? '未覆盖', 'nm', label],
              [
                '模型累计至 2 nm（含外推）',
                d.modelIntegralThrough2NmCm3G ?? '不可用',
                'cm³/g',
                label,
              ],
              ['覆盖段至 2 nm 孔容', d.microporeVolumeThrough2NmCm3G ?? '不可用', 'cm³/g', label],
              [
                '低压对数加权 RMSE (P/P0 ≤0.2)',
                d.lowPressureLogWeighted?.rmse ?? '不可用',
                fitUptakeUnit,
                label,
              ],
            ]);
          }
          if ('externalSurfaceCoefficient' in r && r.externalSurfaceCoefficient !== null)
            summary.addRow(['外表面系数（不计孔容）', r.externalSurfaceCoefficient, null, label]);
          if ('totalAreaM2G' in r)
            summary.addRow([`${r.model} 累计面积`, r.totalAreaM2G, 'm²/g', label]);
          if (r.model === 'NLDFT' && !r.converged) summary.addRow([label, '未收敛，仅供诊断']);
        }
      }
    }
    const provenance = source.provenance ?? {
      origin: source.kind,
      originalSha256: source.sha256,
      unverifiedUnitPages: [],
      rejectedRows: 0,
    };
    if (source.metrics?.length) {
      for (const unit of new Set(source.metrics.map((m) => m.unit))) {
        summary.addRow([]);
        summary.addRow([
          (
            { 'm²/g': '表面积', 'cm³/g': '孔体积', Å: '孔径', nm: '孔径' } as Record<string, string>
          )[unit] ?? '原报告项目',
          '原值',
          '单位',
          '来源页',
        ]);
        for (const m of source.metrics.filter((m) => m.unit === unit))
          summary.addRow([m.label, m.value, m.unit, m.page]);
      }
    }
    summary.addRows([
      [],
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
      ...(source.supplementNotes ?? []).map((note) => ['分析项目与状态', note]),
    ]);
    if (source.points.length) {
      const data = book.addWorksheet(displaySheet);
      heading(data, data.name);
      data.addRow([
        '相对压力 (P/P0)',
        '绝对压力 (mmHg)',
        `吸附量 (${source.unit})`,
        '耗时 (h:min)',
        '饱和压力 (mmHg)',
        '分支',
        '来源页',
      ]).font = { bold: true };
      for (const p of source.points)
        data.addRow([
          p.pp0,
          p.pressureMmHg,
          p.uptake,
          p.elapsed,
          p.saturationMmHg,
          reportLabel(p.branch),
          p.page,
        ]);
      for (const [col, format] of [
        [1, '0.000000000'],
        [2, '0.000000'],
        [3, '0.0000'],
        [5, '0.000000'],
      ] as const)
        data.getColumn(col).numFmt = format;
      const branches = {
        adsorption: source.points.filter((p) => p.branch === 'adsorption'),
        desorption: source.points.filter((p) => p.branch === 'desorption'),
      };
      if (
        !provenance.unverifiedUnitPages.length &&
        branches.adsorption.length + branches.desorption.length === source.points.length &&
        source.points.every((p) => p.uptake >= 0) &&
        new Set(source.points.filter((p) => p.pp0 > 0).map((p) => p.pp0)).size >= 2
      ) {
        for (const scale of ['linear', 'log'] as const) {
          signal?.throwIfAborted();
          const image = await drawIsotherm(
            { sample: source.sample, unit: source.unit, branches, sha256: source.sha256 },
            scale,
          );
          const graph = book.addWorksheet(scale === 'linear' ? '等温线线性图' : '等温线对数图');
          heading(graph, graph.name);
          graph.addImage(book.addImage({ extension: 'png', base64: image.toString('base64') }), {
            tl: { col: 0, row: 5 },
            ext: { width: 740, height: 660 },
          });
        }
      }
    }
    const points = book.addWorksheet(
      source.kind === 'SAM' ? '实测等温线' : source.kind === 'PDF' ? 'PDF提取点' : '导入等温线',
      { state: 'hidden' },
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
      sheet.addRow(['来源页', '提取行', '原文（已省略设备标识和路径）']);
      for (const { page, lines } of source.sourcePages) {
        let pathContinuation = false;
        lines.forEach((line, i) => {
          if (/文件路径|[A-Z]:[\\/]/i.test(line)) {
            pathContinuation = !/\.sam\b/i.test(line);
            return;
          }
          if (pathContinuation) {
            if (/\.sam\b/i.test(line)) {
              pathContinuation = false;
              return;
            }
            if (!/开始时间|测试气体|样品质量|报告时间|完成时间/.test(line)) return;
            pathContinuation = false;
          }
          if (
            /SiCOPE|Climber|CIQTEK|Feel the world|序列号|分析口|设备型号|仪器型号|\.sam\b/i.test(
              line,
            )
          )
            return;
          sheet.addRow([page, i + 1, line]);
        });
      }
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
      if (source.points.length) meta.getCell('A4').value = displaySheet;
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
            source.hkPoints.every((p) => p.smoothed) ? '平滑微分孔容' : '微分孔容',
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
        '面积标准误 (m²/g)',
        'R',
        'BJH 累积面积 (m²/g)',
        '单点 BET 面积 (m²/g)',
        '单点实测 P/P0',
        '单点选取方式',
      ]);
      const dist = results.some((r) => r.model === 'NLDFT' && !r.error)
        ? book.addWorksheet('DFT孔径分布')
        : undefined;
      const bands = dist ? book.addWorksheet('DFT孔宽分段') : undefined;
      bands?.addRow([
        '模型核',
        '分支',
        'λ',
        '孔宽区间 (nm)',
        '分段孔容 (cm³/g)',
        '占比',
        '累计孔容 (cm³/g)',
        '收敛状态',
      ]);
      if (bands) bands.getColumn(6).numFmt = '0.00%';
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
          fits.addRow([
            r.model,
            'modelId' in r ? r.modelId : null,
            r.branch && reportLabel(r.branch),
            r.error,
          ]);
          continue;
        }
        if (r.model === 'HK' || r.model === 'DR' || r.model === 'DA') {
          fits.addRow([
            r.model,
            null,
            reportLabel(r.branch),
            r.warnings.length ? '见模型说明' : '分析完成',
            r.fitPointCount,
          ]);
          const sheet = book.addWorksheet(
            r.model === 'HK' ? 'Horvath-Kawazoe 分析报告' : `${r.model} 分析报告`,
          );
          const data = microporeTable(r, (zh) => zh);
          sheet.addRows([
            ...data.fields,
            ...r.warnings.map((note) => [note]),
            data.header,
            ...data.rows,
          ]);
          sheet.columns.forEach((c) => (c.width = 28));
          continue;
        }
        if (r.model === 'Langmuir' || r.model === 't-Plot') {
          fits.addRow([
            r.model,
            null,
            reportLabel(r.branch),
            r.warnings.length ? '见模型说明' : '分析完成',
            r.fitPointCount,
            null,
            null,
            r.model === 'Langmuir' ? r.areaM2G : null,
            null,
            r.model === 'Langmuir' ? r.areaErrorM2G : null,
            r.correlation,
          ]);
          const s = book.addWorksheet(`${r.model} 分析报告`);
          s.addRows([
            ['拟合项目', '数值'],
            ['斜率', r.slope],
            ['截距', r.intercept],
            ['斜率标准误', r.slopeError],
            ['截距标准误', r.interceptError],
            ['R', r.correlation],
            ['R²', r.rSquared],
            ...(r.model === 'Langmuir'
              ? [
                  ['分析点数', r.fitPointCount],
                  ...langmuirSelection(r),
                  ['Qm (cm³ STP/g)', r.qm],
                  ['b (1/mmHg)', r.bPerMmHg],
                  ['面积 (m²/g)', r.areaM2G],
                ]
              : [
                  ['采用区间', `${r.selectedWindow.join(' – ')} Å`],
                  ['厚度曲线', reportLabel(r.thickness)],
                  ['面积校正因子', r.areaCorrection],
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
          if (r.model === 'Langmuir') s.getColumn(2).alignment = { wrapText: true };
        } else if (r.model === 'NLDFT') {
          fits.addRow([
            r.model,
            r.kernel.modelId,
            reportLabel(r.branch),
            r.converged ? '已收敛' : '未收敛',
            r.fitPointCount,
            r.rmse,
            r.lambda,
            null,
            r.totalPoreVolumeCm3G,
          ]);
          for (const b of presentedBands(r))
            bands?.addRow([
              r.kernel.modelId,
              reportLabel(r.branch),
              r.lambda,
              b.interval + (b.status === 'partial' ? '（部分）' : ''),
              b.volumeCm3G ?? (r.converged ? '未覆盖' : '未收敛'),
              b.fraction,
              b.covered ? b.cumulativeCm3G : null,
              r.converged ? '已收敛' : '未收敛，仅供诊断',
            ]);
          for (const bin of r.distribution)
            dist?.addRow([
              r.kernel.modelId,
              reportLabel(r.branch),
              r.lambda,
              bin.widthAngstrom,
              bin.poreVolumeCm3G,
              bin.cumulativeCm3G,
              r.converged ? '已收敛' : '未收敛：仅供诊断，不用于模型推荐',
            ]);
        } else {
          if (r.model === 'BJH') {
            const name = `BJH ${reportLabel(r.branch)}`;
            let suffix = 1;
            while (book.getWorksheet(suffix === 1 ? name : `${name} ${suffix}`)) suffix++;
            const sheet = book.addWorksheet(suffix === 1 ? name : `${name} ${suffix}`);
            const { header, rows, decimals } = bjhTable(r.distribution);
            sheet.addRow(header);
            decimals.forEach((places, i) => {
              if (places) sheet.getColumn(i + 1).numFmt = '0.' + '0'.repeat(places);
            });
            sheet.addRows(rows);
          }
          fits.addRow([
            r.model,
            null,
            reportLabel(r.branch),
            r.model === 'BET' ? reportLabel(r.status) : '分析完成',
            r.fitPointCount,
            null,
            null,
            r.model === 'BET' ? r.areaM2G : null,
            r.model === 'BJH' ? r.totalPoreVolumeCm3G : null,
            r.model === 'BET' ? r.areaErrorM2G : null,
            r.model === 'BET' ? r.correlation : null,
            r.model === 'BJH' ? r.totalAreaM2G : null,
            r.model === 'BET' ? r.singlePoint?.areaM2G : null,
            r.model === 'BET' ? r.singlePoint?.measuredPP0 : null,
            r.model === 'BET' && r.singlePoint ? reportLabel(r.singlePoint.selection) : null,
          ]);
        }
      }
    }
    if (source.citations) {
      const refs = book.addWorksheet('证据来源');
      refs.addRow(['编号', '解读 / 适用条件', '章节', '行号', '原句', '文件']);
      source.citations.references.forEach((r, i) => {
        const row = refs.addRow([
          `[${i + 1}]`,
          r.explanation ?? r.context ?? '',
          r.section,
          r.line,
          r.quote,
          r.file,
        ]);
        row.height = Math.min(
          400,
          Math.max(
            75,
            20 * Math.ceil(r.quote.length / 30),
            20 * Math.ceil(String(row.getCell(2).value).length / 16),
          ),
        );
        row.alignment = { vertical: 'top', wrapText: true };
      });
    }
    for (const sheet of book.worksheets) {
      if (sheet.state === 'hidden') continue;
      sheet.views = [{ state: 'frozen', ySplit: 1 }];
      sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 13 };
      sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF214565' } };
      sheet.pageSetup = { paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
      sheet.columns.forEach((col, i) => {
        col.width =
          sheet === summary
            ? ([42, 75, 22, 28, 16][i] ?? 24)
            : sheet.name === '证据来源'
              ? [10, 40, 42, 10, 76, 42][i]
              : sheet.name === '原页文字' && i === 2
                ? 115
                : 24;
      });
    }
    const bytes = await book.xlsx.writeBuffer();
    signal?.throwIfAborted();
    const dir = join(dataDir, 'workspace', 'report');
    await mkdir(dir, { recursive: true });
    const path = await reportPath(dir, source.sample, results, 'xlsx');
    await writeFile(path, Buffer.from(bytes), { flag: 'wx' });
    return { reportExcel: path };
  } catch (error) {
    signal?.throwIfAborted();
    return { excelExportError: error instanceof Error ? error.message : 'Excel 导出失败。' };
  }
}
