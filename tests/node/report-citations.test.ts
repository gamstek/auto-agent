import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, readFile, mkdir, writeFile, copyFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { resolveCitations } from '../../corax/lib/report/citations';
import { exportExcel } from '../../corax/lib/report/export/excel';
import { exportSupplementPdf } from '../../corax/lib/report/export/pdf';
import { readPdfPages } from '../../corax/lib/documents/pdf';
import {
  readReport,
  parseReportPages,
  confirmBranchSplit,
} from '../../corax/lib/report/sources/pdf';
import { fitNldft } from '../../corax/lib/report/solvers/nldft';
import { readExcelIsotherm } from '../../corax/lib/report/sources/excel';
import { referenceModelIds, loadModel, modelInfo } from '../../corax/lib/report/sicope/models';
const root = resolve('corax');
test('confirmed split rebuilds original selections without stale marks', () => {
  const report = parseReportPages([
    {
      page: 1,
      lines: [
        'SiCOPE',
        '等温线表格报告',
        '吸附量 (cm³/g STP)',
        '0.1 76 10 00:01 760',
        '0.2 152 15 00:02 760',
        '0.3 228 19 00:03 760',
        '0.25 190 18 00:04 760',
      ],
    },
    {
      page: 2,
      lines: [
        '相对 吸附量 1/[Q(p°/p-1)]',
        '压力 (cm³/g STP)',
        '0.1 10 0.011',
        '0.2 15 0.017',
        '0.3 19 0.023',
      ],
    },
  ]);
  assert.equal(report.branchSource, 'unknown');
  confirmBranchSplit(report, 3);
  assert.deepEqual(
    report.branches.adsorption.map((p) => p.reportUse?.bet),
    [2, 2, 2],
  );
  confirmBranchSplit(report, 2);
  assert.ok(report.points.every((p) => !p.reportUse));
});
test('external surface stays in the fit but not in the physical distribution', async () => {
  for (const id of ['model004', 'model102', 'model202'] as const) {
    const k = await loadModel(id, root);
    const fit = await fitNldft(
      k,
      [0.00001, 0.0001, 0.001, 0.01, 0.03].map((pp0, i) => ({ pp0, uptake: i * 10 + 1 })),
      { pointSelection: 'measured', lambda: 1 },
    );
    assert.equal(fit.distribution.length, k.widths.length - 1);
    assert.equal(fit.distribution.at(-1)?.widthAngstrom, k.widths.at(-2));
    assert.equal(
      fit.totalPoreVolumeCm3G,
      fit.distribution.reduce((a, b) => a + b.poreVolumeCm3G, 0),
    );
    assert.ok('externalSurfaceCoefficient' in fit && fit.externalSurfaceCoefficient !== null);
  }
});
const source = {
  file: 'MASTER_KB.md' as const,
  line: 219,
  quote: '首个局部极大值拐点即为物理合法的最高右边界上限',
};
const advice = {
  decision: 'Check the BET upper limit',
  basis: 'Page 4: Q(1-p) decreases at the last point.',
  sources: [source],
};
test('long source rows need no keyword and do not invalidate the rest of a batch', async () => {
  const sources = [
    { file: 'MASTER_KB.md' as const, line: 181, section: 'MOD-001' },
    { file: 'MASTER_KB.md' as const, line: 358, section: 'EXT-002' },
  ];
  const result = await resolveCitations([{ ...advice, sources }], root);
  assert.equal(result.conclusions[0].markers, '[1][2]');
  assert.ok(result.references[0].quote.length > 320);
  assert.ok(result.references[0].table?.endsWith(result.references[0].quote));
  assert.match(result.references[1].quote, /顺延上移至微孔填充结束后/);
  await assert.rejects(
    resolveCitations(
      [{ ...advice, sources: [{ ...sources[1], keyword: '双区间交集同步红线' }] }],
      root,
    ),
    /无法唯一定位/,
  );
});
test('full table row retains its source header without including other data rows', async () => {
  const ref = { file: 'MASTER_KB.md' as const, line: 229, section: 'BET-002' };
  const { references } = await resolveCitations(
    [{ ...advice, sources: [ref, { ...ref, keyword: '介孔凝聚' }] }],
    root,
  );
  const table = references[0].table!;
  assert.equal(table.split('\n').length, 3);
  assert.match(table, /等温线 \/ 材料类型/);
  assert.ok(table.endsWith(references[0].quote));
  assert.equal(references[1].table, undefined);
});
test('DFT-001: extract the original line without transcribing the formula or punctuation', async () => {
  const ref = { file: 'MASTER_KB.md' as const, line: 311, section: 'DFT-001' };
  const lookup = (extra: Partial<typeof ref> & { quote?: string; keyword?: string } = {}) =>
    resolveCitations([{ ...advice, sources: [{ ...ref, ...extra }] }], root);
  const result = await lookup();
  assert.match(result.references[0].quote, /主峰位于核有效孔宽内部/);
  assert.equal(
    (await lookup({ keyword: '低压对数坐标' })).references[0].quote,
    result.references[0].quote,
  );
  await assert.rejects(lookup({ section: 'DFT-002' }), /所属章节/);
  await assert.rejects(lookup({ keyword: '孔宽度?部' }), /无法唯一定位/);
  await assert.rejects(lookup({ quote: '主峰位于核有效孔宽度?部' }), /不符/);
  await assert.rejects(lookup({ line: 312 }), /正文/);
});
test('numbered evidence is tied to an actual section, deduplicated and checked before delivery', async () => {
  const result = await resolveCitations([advice, advice], root);
  assert.equal(result.references.length, 1);
  assert.match(result.references[0].section, /BET-001/);
  assert.deepEqual(
    result.conclusions.map((c) => c.markers),
    ['[1]', '[1]'],
  );
  for (const bad of [
    { ...source, line: 1 },
    { ...source, quote: '并不存在的引文' },
  ])
    await assert.rejects(resolveCitations([{ ...advice, sources: [bad] }], root), /不符/);
});
test('DFT catalog reflects kernel geometry and excludes the external surface sentinel from pore limits', async () => {
  const table = await readFile(
    join(
      root,
      'skills/device-automation/references/gas_adsorption_kb/instrument_specs/计算引擎参数接口与物性常数表.md',
    ),
    'utf8',
  );
  for (const id of referenceModelIds) {
    const info = modelInfo(await loadModel(id, root));
    const row = table.split('\n').find((l) => l.startsWith('| **`' + id + '`** |'))!;
    assert.equal(Number(row.split('|')[2].split('`')[1]), info.geometryCode, id);
    const [lo, hi] = row.split('|')[6].replaceAll('`', '').split('~').map(Number);
    assert.ok(
      Math.abs(info.poreWidthRangeAngstrom[0]! - lo) < 0.006 &&
        Math.abs(info.poreWidthRangeAngstrom[1]! - hi) < 0.006,
      id,
    );
  }
});
test('neutral report retains measurements, plot sheets, evidence and a readable precise point table', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'report-layout-'));
  try {
    const citations = await resolveCitations([advice], root);
    const points = [0.00000012, 0.3, 0.7].map((pp0, i) => ({
      pp0,
      uptake: 10 + i,
      pressureMmHg: pp0 * 760,
      saturationMmHg: 760,
      elapsed: '01:30',
      page: 4,
      branch: 'adsorption',
    }));
    const sha256 = '1'.repeat(64);
    const out = await exportExcel(
      dir,
      {
        citations,
        sample: 'A',
        kind: 'PDF',
        points,
        gas: 'N2',
        temperatureK: 77.35,
        unit: 'cm3(STP)/g',
        sha256,
        sourcePages: [
          {
            page: 4,
            lines: [
              'SiCOPE',
              '版本：2.0 | 序列号 # TEST-ID 分析口2',
              '文件路径：E:/sample/',
              'private.SAM',
              '0.3 228 11 01:30 760',
            ],
          },
        ],
      },
      [],
    );
    assert.ok(out.reportExcel, out.excelExportError);
    const book = new (createRequire(join(root, 'package.json'))('exceljs').Workbook)();
    await book.xlsx.readFile(out.reportExcel);
    for (const name of ['等温线线性图', '等温线对数图'])
      assert.equal(book.getWorksheet(name).getImages().length, 1);
    assert.equal(book.getWorksheet('等温线表格报告').getCell('E7').value, 760);
    assert.equal(book.getWorksheet('证据来源').getCell('E2').value, source.quote);
    assert.deepEqual(book.getWorksheet('概要报告').getCell('C7').value, {
      formula: `HYPERLINK("#'证据来源'!A2","[1]")`,
      result: '[1]',
    });
    assert.doesNotMatch(
      JSON.stringify(book.getWorksheet('原页文字').getSheetValues()),
      /SiCOPE|TEST-ID|private|文件路径/,
    );
    const imported = await readExcelIsotherm({ type: 'xlsx', path: out.reportExcel });
    assert.equal(imported.rows[0].pp0, points[0].pp0);
    book.getWorksheet('等温线表格报告').getCell('C7').value = 999;
    const edit = join(dir, 'changed.xlsx');
    await book.xlsx.writeFile(edit);
    await assert.rejects(readExcelIsotherm({ type: 'xlsx', path: edit }), /冲突.*C7/);
    const meta = book.getWorksheet('_report').getCell('A3');
    meta.value = JSON.stringify({ ...JSON.parse(meta.value), origin: 'SAM' });
    await book.xlsx.writeFile(edit);
    const explicit = await readExcelIsotherm({
      type: 'xlsx',
      path: edit,
      mapping: {
        sheet: '等温线表格报告',
        firstRow: 7,
        lastRow: 9,
        pressureColumn: 'A',
        uptakeColumn: 'C',
        gas: 'N2',
        temperatureK: 77.35,
        branch: 'adsorption',
        uptakeUnit: 'cm3(STP)/g',
      },
    });
    assert.equal(explicit.rows[0].uptake, 999);
    assert.equal(explicit.locator.origin, 'SAM');
    const pdf = await exportSupplementPdf(
      dir,
      {
        sample: { name: 'A', port: '1', sam: 'E:/private.SAM' },
        sha256,
        branchSource: 'explicit',
        branches: { adsorption: points, desorption: [] },
        summaryMetrics: [],
        uptakeUnit: 'cm3(STP)/g',
        sourceFormat: 'PDF',
        citations,
      },
      [],
      undefined,
      undefined,
      'en',
    );
    const text = (await readPdfPages(pdf)).pages.flatMap((p) => p.lines).join(' ');
    const standard = 'standards/GB_T_19587-2017_气体吸附BET法测定固态物质比表面积.pdf';
    await mkdir(join(dir, 'standards'));
    await copyFile(pdf, join(dir, standard));
    const ref = await resolveCitations(
      [
        {
          ...advice,
          sources: [{ file: standard, page: 1, line: 1, quote: 'Isotherm Analysis Report' }],
        },
      ],
      root,
      dir,
    );
    assert.equal(ref.references[0].section, '第 1 页');
    const card = 'experience_cards/EXP-001_sample.md';
    const kb = join(dir, 'skills/device-automation/references/gas_adsorption_kb');
    await mkdir(join(kb, 'experience_cards'), { recursive: true });
    for (const status of ['active', 'deprecated']) {
      await writeFile(join(kb, card), `status: ${status}\n卡片原文`);
      const check = resolveCitations(
        [{ ...advice, sources: [{ file: card, line: 2, quote: '卡片原文' }] }],
        dir,
      );
      if (status === 'active') assert.equal((await check).references.length, 1);
      else await assert.rejects(check, /生效/);
    }
    assert.match(text, /\[1\]/);
    assert.match(text, /MASTER_KB\.md/);
    assert.match(text, /BET-001/);
    assert.doesNotMatch(text, /SiCOPE|private\.SAM|Port \(SAM|Source SAM/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('isotherm continuation pages retain points, metadata and branch split', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pdf-pages-'));
  try {
    const rows = Array.from({ length: 73 }, (_, i) => ({
      pp0: (i < 50 ? i + 1 : 99 - i) / 100,
      pressureMmHg: (i < 50 ? i + 1 : 99 - i) * 7.6,
      uptake: 10 + i,
      saturationMmHg: 760,
      elapsed: '01:30',
    }));
    const file = await exportSupplementPdf(
      dir,
      {
        sample: {
          name: 'Test',
          temperatureK: 77.35,
          gas: 'N2',
          massG: 0.42,
          completedAt: '2026/11/11 12:13:14',
        },
        sha256: '1'.repeat(64),
        branchSource: 'explicit',
        branches: { adsorption: rows.slice(0, 50), desorption: rows.slice(50) },
        measuredRows: rows,
        summaryMetrics: [],
        uptakeUnit: 'cm3(STP)/g',
        sourceFormat: 'PDF',
      },
      [],
      undefined,
      undefined,
      'en',
    );
    const report = await readReport(file);
    assert.equal(report.points.length, 73);
    assert.equal(report.branches.desorption.length, 23);
    assert.equal(report.sample.name, 'Test');
    assert.equal(report.sample.temperatureK, 77.35);
    assert.equal(report.sample.massG, 0.42);
    assert.equal(report.sample.gas, 'N2');
    assert.equal(report.sample.completedAt, '2026/11/11 12:13:14');
    assert.deepEqual(
      report.points.map((p) => p.uptake),
      rows.map((p) => p.uptake),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
