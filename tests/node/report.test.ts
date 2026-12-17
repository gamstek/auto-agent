import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { calculateIsotherm, isothermSchema } from 'auto-agent/report';
import { kernelResponse, parseKernel } from '../../corax/lib/report/sicope/kernel';
import { loadModel, modelIds } from 'auto-agent/nldft-models';
import { fitNldft } from '../../corax/lib/report/solvers/nldft';
import { parseReportPages, readReport } from '../../corax/lib/report/sources/pdf';
import { planSupplement } from '../../corax/lib/report/supplement';
import { exportSupplementPdf } from '../../corax/lib/report/export/pdf';
import { fitBjh } from '../../corax/lib/report/solvers/bjh';
import { readSamIsotherm, exportSamPoints } from '../../corax/lib/report/sources/sam';
import { saveSamResults } from '../../corax/lib/report/export/results';
import { exportExcel } from '../../corax/lib/report/export/excel';
import reportTool from '../../corax/tools/report';
import readExcelTool from '../../corax/tools/read_excel';
import { readExcelIsotherm } from '../../corax/lib/report/sources/excel';
import { reportInput } from '../../corax/lib/report/input';
import { readPrintedTables } from '../../corax/lib/report/sources/printed-tables';
import { elapsedClock } from '../../corax/lib/report/display';

test('instrument tables retain printed time, continuation rows, selection marks and original formula', () => {
  const { tables, formulas } = readPrintedTables([
    {
      page: 4,
      lines: [
        '相对 绝对 吸附量 耗时 饱和压力',
        '压力 (mmHg) (cm³/g STP) (h:min)',
        '01:22 765.857462',
        '0.000000725 0.000557 10.5706 02:15 768.009520',
      ],
    },
    {
      page: 11,
      lines: [
        'BET 报告',
        '相对 吸附量 1/[Q(p°/p-1)]',
        '压力 (cm³/g STP)',
        '0.01 2 0.005',
        '0.02 3 0.006',
        '0.03 4 0.007',
      ],
    },
    {
      page: 12,
      lines: ['相对 吸附量 1/[Q(p°/p-1)]', '压力 (cm³/g STP)', '0.04 5 0.008', '0.05 6 0.009'],
    },
    {
      page: 18,
      lines: ['t-Plot 报告', '厚度范围：3.5000 到 5.0000 Å', 't = [13.99/(0.034-log(p/p°))]^0.5'],
    },
    {
      page: 19,
      lines: [
        't-Plot 报告数据',
        '相对压力 统计厚度 吸附量 合适的',
        '(Å) (cm³/g STP)',
        '0.06448 3.3800 323.9350',
        '0.07929 3.5112 328.0585 *',
      ],
    },
    {
      page: 21,
      lines: [
        'BJH 吸附孔径分布报告',
        '孔宽 平均孔宽 增量孔体积 累积孔体积 增量孔面积 累积孔面积',
        '范围 (Å) (Å) (cm³/g) (cm³/g) (m²/g) (m²/g)',
        '2797.2 - 1523.9 1810.5 0.000754 0.000754 0.017 0.017',
      ],
    },
  ]);
  assert.deepEqual(
    tables.map((t) => t.rows.length),
    [2, 5, 2, 1],
  );
  assert.equal(tables[0].rows[0][3], '01:22');
  assert.equal(tables[0].rows[1][3], '02:15');
  assert.deepEqual(
    tables[2].rows.map((r) => r[3]),
    ['', '*'],
  );
  assert.equal(formulas[1].text, 't = [13.99/(0.034-log(p/p°))]^0.5');
  assert.equal(tables[3].rows[0][0], '2797.2 – 1523.9');
  assert.equal(elapsedClock('2026/11/25 21:53:58', '2026-11-26 00:08:58'), '02:15');
  assert.equal(elapsedClock(undefined, '2026-11-26 00:08:58'), undefined);
});

test('DFT distinguishes uncovered bands, zero volume and a bin exactly at 50 nm', async () => {
  const { sumPoreBands } = await import('../../corax/lib/report/solvers/pore-bands');
  const { presentedBands } = await import('../../corax/lib/report/export/pore-tables');
  const distribution = [10, 50, 500].map((widthAngstrom, i) => ({
    widthAngstrom,
    poreVolumeCm3G: i === 1 ? 0 : 1,
  }));
  const poreBands = sumPoreBands(distribution);
  const rows = presentedBands({
    distribution,
    poreBands,
    kernel: { poreWidthRangeAngstrom: [10, 500] },
  });
  assert.deepEqual(
    rows.map((b) => b.volumeCm3G),
    [null, null, 1, 0, 0, 1, null],
  );
  assert.deepEqual(
    rows.map((b) => b.fraction),
    [null, null, 0.5, 0, 0, 0.5, null],
  );
  assert.equal(poreBands.at(-1)!.cumulativeCm3G, 2);
});

test('DFT enforces physical kernel geometry and the Q002 pressure ceiling', async () => {
  const results = await calculateIsotherm(
    {
      gas: 'N2',
      temperatureK: 77.3,
      uptakeUnit: 'cm3(STP)/g',
      branches: {
        adsorption: [0.001, 0.01, 0.1, 0.99].map((pp0, i) => ({ pp0, uptake: 50 + i })),
        desorption: [],
      },
    },
    {
      nldft: [
        { modelId: 'modelQ004', geometry: 0 },
        { modelId: 'modelQ002', maxPP0: 0.99 },
        { modelId: 'modelQ002', geometry: 0, lambda: 1, poreWidthEdgesNm: [1, 100] },
      ],
    },
    undefined,
    projectRoot,
  );
  assert.match(results[0].error!, /孔形编号应为 3/);
  assert.match(results[1].error!, /0\.989/);
  const fit = results[2];
  assert.ok(fit.model === 'NLDFT' && fit.error === undefined);
  assert.equal(fit.options.maxPP0, 0.989);
  assert.ok(fit.diagnostics.lowPressureLogWeighted);
  const { presentedBands } = await import('../../corax/lib/report/export/pore-tables');
  assert.ok(presentedBands(fit).every((b) => !b.covered || b.coveredMaxWidthNm! <= 36.065));
});

test('restricted high pressure DFT cannot infer micropores from an inserted 20 Å grid point', async () => {
  const { presentedBands } = await import('../../corax/lib/report/export/pore-tables');
  const { commonGrid } = await import('../../corax/lib/report/solvers/dft-diagnostics');
  const data = {
    gas: 'N2',
    temperatureK: 77.3,
    uptakeUnit: 'cm3(STP)/g' as const,
    branches: {
      adsorption: [0.6, 0.64, 0.7, 0.78, 0.81, 0.86, 0.9, 0.94, 0.98].map((pp0, i) => ({
        pp0,
        uptake: 100 + i,
      })),
      desorption: [],
    },
  };
  const [a, b] = await calculateIsotherm(
    data,
    {
      nldft: [
        { modelId: 'modelQ004', lambda: 100 },
        { modelId: 'model003', lambda: 10 },
      ],
    },
    undefined,
    projectRoot,
  );
  assert.ok(
    a.model === 'NLDFT' && a.error === undefined && b.model === 'NLDFT' && b.error === undefined,
  );
  assert.equal(a.diagnostics.microporeVolumeThrough2NmCm3G, null);
  assert.ok(
    presentedBands(a)
      .slice(0, 3)
      .every((p) => p.status === 'uncovered' && p.volumeCm3G === null),
  );
  const [common] = commonGrid(data, [
    { id: 'a', result: a },
    { id: 'b', result: b },
  ]);
  assert.ok(common.count >= 2 && common.models?.length === 2);
  for (const model of common.models) assert.equal(model.predictions.length, common.count);
});

test('model-facing report schema uses homogeneous array items for all pressure ranges', async () => {
  const { asSchema } = createRequire(resolve('corax/package.json'))('ai');
  const schema = await asSchema(reportTool.inputSchema).jsonSchema;
  const ranges = new Set<string>();
  JSON.stringify(schema, (key, value) => {
    if (key === 'items') assert.ok(!Array.isArray(value), 'provider rejects tuple items');
    if (key === 'isothermRange' || key === 'isothermRangeMmHg') {
      ranges.add(key);
      assert.equal(value.items.type, 'number');
      assert.equal(value.minItems, 2);
      assert.equal(value.maxItems, 2);
    }
    return value;
  });
  assert.equal(ranges.size, 2);
});

test('Langmuir requires explicit relative units instead of inferring them from a sub-mmHg upper limit', () => {
  const request = (langmuir: object) => ({
    action: 'analyze',
    source: { type: 'pdf', path: 'fixture.pdf' },
    calculations: { langmuir },
  });
  const relative = { minPP0: 0, maxPP0: 0.615431 };
  assert.equal(reportInput.safeParse(request(relative)).success, false);
  assert.ok(reportInput.safeParse(request({ ...relative, pressureUnit: 'P/P0' })).success);
  assert.ok(
    reportInput.safeParse(request({ minPressureMmHg: 0, maxPressureMmHg: 0.615431 })).success,
  );
});

const lowPressurePdf = process.env.SICOPE_LOW_PRESSURE_PDF;
test(
  'SiCOPE Langmuir pressure windows retain the first point and differ by one point',
  { skip: !lowPressurePdf },
  async () => {
    const { sample, branches } = await readReport(lowPressurePdf!);
    for (const [maxPressureMmHg, count, last, area, error, qm, b] of [
      [0.615431, 15, 0.423098, 987.9376, 25.3006, 226.9776, 56.923917],
      [0.815431, 16, 0.688905, 1053.8238, 22.492, 242.1149, 44.256298],
    ]) {
      const [fit] = await calculateIsotherm(
        { ...sample, branches, uptakeUnit: 'cm3(STP)/g' },
        { langmuir: { minPressureMmHg: 0, maxPressureMmHg } },
        undefined,
        projectRoot,
      );
      assert.ok(fit.model === 'Langmuir' && fit.error === undefined);
      assert.equal(fit.fitPointCount, count);
      assert.deepEqual(fit.selection.actualPressureMmHg, [0.000193, last]);
      assert.deepEqual(
        fit.selection.selectedPoints,
        Array.from({ length: count }, (_, i) => i + 1),
      );
      // The supplied PDF prints mmHg to six places and uptake to four.
      assert.ok(Math.abs(fit.areaM2G - area) < 0.003);
      assert.ok(Math.abs(fit.areaErrorM2G - error) < 0.002);
      assert.ok(Math.abs(fit.qm - qm) < 0.001);
      assert.ok(Math.abs(fit.bPerMmHg - b) < 0.003);
    }
  },
);

test('report contract rejects incompatible requests before file IO', () => {
  const source = { type: 'pdf', path: 'fixture.pdf' };
  for (const invalid of [
    ...['inspect', 'evidence', 'export', 'compare', 'analyze', 'plot'].map((action) => ({
      action,
      source: { type: 'sam', path: 'fixture.sam', uptakeUnit: 'mmol/g' },
      ...(action === 'export'
        ? { output: { formats: ['pdf'] } }
        : action === 'compare'
          ? { trials: [{ id: 'a', calculations: { bet: {} } }] }
          : action === 'analyze'
            ? { calculations: { bet: {} } }
            : {}),
    })),
    { action: 'export', source, output: { formats: ['csv'] } },
    { action: 'analyze', source },
    { action: 'inspect', source, output: { formats: ['xlsx'] } },
    { action: 'export', source },
    { action: 'analyze', source, calculations: {} },
    {
      action: 'supplement',
      source: { type: 'sam', path: 'a.sam', uptakeUnit: 'mmol/g' },
      targets: ['bet'],
    },
    { action: 'analyze_sam', samPath: 'a.sam' },
    {
      action: 'supplement',
      source,
      targets: ['bet'],
      calculations: { nldft: [{ modelId: 'model001' }] },
    },
    {
      action: 'supplement',
      source,
      targets: ['bjh_adsorption'],
      calculations: { bjh: [{ branch: 'desorption' }] },
    },
  ])
    assert.equal(reportInput.safeParse(invalid).success, false);
  assert.ok(
    reportInput.safeParse({
      action: 'supplement',
      source,
      targets: ['bet'],
      calculations: { adsId: 'N2' },
      output: { formats: ['pdf', 'xlsx'] },
    }).success,
  );
});

test('offline SAM model comparison persists full distributions and generates a source-based PDF', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sam-batch-'));
  try {
    const file = join(dir, 'sample.sam');
    const data = Array.from({ length: 24 }, (_, i) => ({
      PointType: 1,
      PP0: (24 - i) / 25,
      Q: 30 * Math.log1p(i + 1),
    }));
    await writeFile(
      file,
      JSON.stringify({
        'sample name': 'fixture',
        analysisStatus: 0x2040,
        'analysis conditions': {
          'adsorptive properties': { mnemonic: 'N2' },
          'p0 and temperature options': { temperature: -195.85 },
        },
        'analysis data': data,
      }),
    );
    const source = await readSamIsotherm(file, 'mmol/g');
    const results = await calculateIsotherm(
      source.isotherm,
      {
        nldft: [
          { modelId: 'model001', branch: 'desorption', lambda: 0.02, pointSelection: 'measured' },
          { modelId: 'model003', branch: 'desorption', lambda: 0.02, pointSelection: 'measured' },
        ],
      },
      undefined,
      resolve('corax'),
    );
    const saved = await saveSamResults(dir, source, results);
    const full = JSON.parse(await readFile(saved.path, 'utf8'));
    assert.equal(full.samSha256, source.sha256);
    assert.equal(full.sourceUptakeUnit, 'mmol/g');
    assert.equal(full.fitUptakeUnit, 'cm3(STP)/g');
    for (const r of full.results) {
      const pressures = r.fit.map((p: { pp0: number }) => p.pp0);
      const summary = full.comparison.find(
        (x: { modelId: string }) => x.modelId === r.kernel.modelId,
      );
      assert.deepEqual(summary.pressureRange, [Math.min(...pressures), Math.max(...pressures)]);
      assert.equal(summary.rmseUnit, full.fitUptakeUnit);
      for (const p of r.fit) assert.equal(p.uptake, data.find((d) => d.PP0 === p.pp0)!.Q * 22.414);
    }
    assert.deepEqual(
      full.comparison.map((r: { modelId: string }) => r.modelId),
      ['model001', 'model003'],
    );
    assert.ok(full.results.every((r: { distribution: unknown[] }) => r.distribution.length > 0));
    const marked = await exportExcel(
      dir,
      { kind: 'SAM', sha256: source.sha256, unit: 'mmol/g', points: source.rows },
      results.map((r, i) =>
        r.model === 'NLDFT' && r.error === undefined ? { ...r, converged: i === 0 } : r,
      ),
    );
    const Excel = createRequire(resolve('corax/package.json'))('exceljs');
    const checked = new Excel.Workbook();
    await checked.xlsx.readFile(marked.reportExcel);
    const bins = checked.getWorksheet('DFT孔径分布').getSheetValues().slice(2);
    assert.equal(
      bins.length,
      full.results.reduce(
        (n: number, r: { distribution: unknown[] }) => n + r.distribution.length,
        0,
      ),
    );
    for (const row of bins)
      assert.equal(row[7], row[1] === 'model001' ? '已收敛' : '未收敛：仅供诊断，不用于模型推荐');
    const pdf = await exportSupplementPdf(
      dir,
      {
        sample: { name: source.sample, gas: 'N2' },
        branches: source.isotherm.branches,
        branchSource: 'SAM PointType',
        sha256: source.sha256,
        summaryMetrics: [],
        uptakeUnit: source.isotherm.uptakeUnit,
      },
      results,
      undefined,
      undefined,
      process.platform === 'linux' ? 'en' : 'zh-CN',
    );
    assert.equal((await readFile(pdf)).subarray(0, 5).toString(), '%PDF-');
    // Make only the PDF destination unwritable. Exercise the real tool response
    // so an error cannot hide the model comparison.
    const isolated = await mkdtemp(join(tmpdir(), 'sam-export-failure-'));
    const oldConfig = process.env.AUTO_AGENT_CONFIG,
      oldRoot = process.env.AUTO_AGENT_PROJECT_ROOT;
    try {
      const config = join(isolated, 'config.json');
      await writeFile(config, JSON.stringify({ dataDir: isolated }));
      process.env.AUTO_AGENT_CONFIG = config;
      process.env.AUTO_AGENT_PROJECT_ROOT = resolve('corax');
      await mkdir(join(isolated, 'workspace'));
      const inputBook = await exportExcel(
        isolated,
        {
          kind: 'XLSX',
          sha256: source.sha256,
          gas: 'N2',
          temperatureK: 77.3,
          unit: 'mmol/g',
          points: source.rows,
        },
        [],
      );
      assert.ok(inputBook.reportExcel);
      const bookSource = { type: 'xlsx' as const, path: inputBook.reportExcel };
      await assert.rejects(
        async () =>
          reportTool.execute!(
            {
              action: 'export',
              source: { type: 'sam', path: file, uptakeUnit: 'mmol/g' },
              output: { formats: ['pdf'] },
            } as never,
            {} as never,
          ),
        /SAM/,
      );
      const reportFolder = join(isolated, 'workspace', 'report');
      const copy = join(isolated, 'input.xlsx');
      await writeFile(copy, await readFile(inputBook.reportExcel));
      bookSource.path = copy;
      await rm(reportFolder, { recursive: true, force: true });
      await writeFile(join(isolated, 'workspace', 'report'), 'block report exports');
      const output = JSON.parse(
        String(
          await reportTool.execute!(
            {
              action: 'export',
              source: bookSource,
              calculations: {
                nldft: [{ modelId: 'model001', branch: 'desorption', lambda: 0.02 }],
              },
              output: { formats: ['pdf'], language: 'en' },
            },
            {} as never,
          ),
        ),
      );
      assert.ok(output.exportErrors.pdf);
      assert.equal(output.reportPdf, undefined);
      assert.equal(output.comparison[0].modelId, 'model001');
      assert.equal(
        JSON.parse(await readFile(output.resultsPath, 'utf8')).fitUptakeUnit,
        'cm3(STP)/g',
      );
      assert.deepEqual(
        output.artifacts.map((a: { path: string }) => a.path),
        [output.resultsPath],
      );
      await rm(join(isolated, 'workspace', 'report'));
      const auxiliaryDir = join(isolated, 'workspace', 'reports');
      await rm(auxiliaryDir, { recursive: true });
      await writeFile(auxiliaryDir, 'block JSON');
      const partial = JSON.parse(
        String(
          await reportTool.execute!(
            {
              action: 'export',
              source: bookSource,
              calculations: {
                nldft: [{ modelId: 'model001', branch: 'desorption', lambda: 0.02 }],
              },
              output: { formats: ['pdf', 'xlsx'], language: 'en' },
            },
            {} as never,
          ),
        ),
      );
      assert.deepEqual(Object.keys(partial.exportErrors), ['json']);
      assert.equal(partial.comparison[0].modelId, 'model001');
      assert.deepEqual(
        partial.artifacts.map((a: { path: string }) => a.path).sort(),
        [partial.reportPdf, partial.reportExcel].sort(),
      );
      assert.equal((await readFile(partial.reportPdf)).subarray(0, 5).toString(), '%PDF-');
      assert.equal((await readFile(partial.reportExcel)).subarray(0, 2).toString(), 'PK');
      await rm(auxiliaryDir);
      const sample = JSON.parse(await readFile(file, 'utf8'));
      Object.assign(sample, {
        mass: { 'sample mass': 0.1383 },
        port: 2,
        completed: '2026/11/26 14:54:02',
      });
      sample['analysis data'].unshift({ PointType: 0, PP0: 0, Q: 0 });
      sample['analysis data'][1].PP0 = 7.249144526054463e-7;
      await writeFile(file, JSON.stringify(sample));
      const original = await readSamIsotherm(file, 'mmol/g');
      const legacy = await exportExcel(
        isolated,
        {
          kind: 'SAM',
          sha256: original.sha256,
          gas: original.isotherm.gas,
          temperatureK: original.isotherm.temperatureK,
          unit: 'mmol/g',
          points: original.rows,
        },
        [],
      );
      assert.ok(legacy.reportExcel);
      await assert.rejects(
        async () =>
          reportTool.execute!(
            { action: 'inspect', source: { type: 'xlsx', path: legacy.reportExcel! } },
            {} as never,
          ),
        /来自 SAM/,
      );
      await assert.rejects(
        async () =>
          reportTool.execute!(
            {
              action: 'export',
              source: { type: 'xlsx', path: legacy.reportExcel! },
              output: { formats: ['pdf'] },
            },
            {} as never,
          ),
        /来自 SAM/,
      );
      const receipt = await exportExcel(
        isolated,
        {
          kind: 'XLSX',
          sha256: original.sha256,
          gas: original.isotherm.gas,
          temperatureK: original.isotherm.temperatureK,
          unit: 'mmol/g',
          points: original.rows,
        },
        [],
      );
      assert.ok(receipt.reportExcel);
      await assert.rejects(
        async () =>
          reportTool.execute!(
            {
              action: 'inspect',
              source: { type: 'sam', path: file, uptakeUnit: 'mmol/g' },
            } as never,
            {} as never,
          ),
        /不读取 SAM/,
      );
      const excel = createRequire(resolve('corax/package.json'))('exceljs');
      const wb = new excel.Workbook();
      await wb.xlsx.readFile(receipt.reportExcel);
      const sheet = wb.getWorksheet('导入等温线');
      assert.equal(sheet.rowCount, 26);
      assert.equal(sheet.getCell('E3').value, '7.249144526054463e-7');
      assert.equal(typeof sheet.getCell('C3').value, 'number');
      const imported = await readExcelIsotherm({ type: 'xlsx', path: receipt.reportExcel });
      assert.equal(imported.locator.origin, 'XLSX');
      const repeat = JSON.parse(
        String(
          await reportTool.execute!(
            {
              action: 'export',
              source: { type: 'xlsx', path: receipt.reportExcel },
              output: { formats: ['xlsx'] },
            },
            {} as never,
          ),
        ),
      );
      const twice = await readExcelIsotherm({ type: 'xlsx', path: repeat.reportExcel });
      assert.equal(twice.locator.origin, 'XLSX');
      assert.equal(twice.locator.originalSha256, original.sha256);
      const custom = wb.addWorksheet('独立实验');
      custom.addRow([0.1, 10]);
      const mixedPath = join(isolated, 'mixed.xlsx');
      await wb.xlsx.writeFile(mixedPath);
      const mixed = await readExcelIsotherm({
        type: 'xlsx',
        path: mixedPath,
        mapping: {
          sheet: custom.name,
          firstRow: 1,
          lastRow: 1,
          pressureColumn: 'A',
          uptakeColumn: 'B',
          branch: 'adsorption',
          gas: 'N2',
          temperatureK: 77.3,
          uptakeUnit: 'mmol/g',
        },
      });
      assert.equal(mixed.locator.origin, 'XLSX');
      assert.equal(mixed.locator.originalSha256, mixed.sha256);
      assert.equal(mixed.locator.workbookProvenance?.originalSha256, original.sha256);
      const pdfBook = await exportExcel(
        isolated,
        {
          kind: 'PDF',
          sha256: 'a'.repeat(64),
          gas: 'N2',
          temperatureK: 77.3,
          unit: 'cm3(STP)/g',
          points: [{ branch: 'adsorption', pp0: 0.1, uptake: 10 }],
          provenance: {
            origin: 'PDF',
            originalSha256: 'a'.repeat(64),
            unverifiedUnitPages: [7],
            rejectedRows: 2,
          },
        },
        [],
      );
      assert.ok(pdfBook.reportExcel);
      const restricted = JSON.parse(
        String(
          await reportTool.execute!(
            {
              action: 'export',
              source: { type: 'xlsx', path: pdfBook.reportExcel },
              output: { formats: ['xlsx'] },
            },
            {} as never,
          ),
        ),
      );
      await assert.rejects(
        async () =>
          reportTool.execute!(
            {
              action: 'analyze',
              source: {
                type: 'xlsx',
                path: restricted.reportExcel,
                mapping: {
                  sheet: '导入等温线',
                  firstRow: 2,
                  lastRow: 2,
                  pressureColumn: 'C',
                  uptakeColumn: 'D',
                  branch: 'adsorption',
                  gas: 'N2',
                  temperatureK: 77.3,
                  uptakeUnit: 'cm3(STP)/g',
                },
              },
              calculations: { bet: {} },
            },
            {} as never,
          ),
        /第 7 页.*不能复算/,
      );
      assert.deepEqual(imported.isotherm, original.isotherm);
      const params = {
        nldft: [
          {
            modelId: 'model001' as const,
            branch: 'desorption' as const,
            lambda: 0.02,
            pointSelection: 'measured' as const,
          },
        ],
      };
      const checkedFit = JSON.parse(
        String(
          await reportTool.execute!(
            {
              action: 'analyze',
              source: { type: 'xlsx', path: receipt.reportExcel },
              calculations: params,
            },
            {} as never,
          ),
        ),
      );
      assert.deepEqual(
        JSON.parse(await readFile(checkedFit.resultsPath, 'utf8')).results,
        await calculateIsotherm(original.isotherm, params, undefined, projectRoot),
      );
      sheet.getCell('C3').value = 0.25;
      const conflict = join(isolated, 'edited.xlsx');
      await wb.xlsx.writeFile(conflict);
      await assert.rejects(readExcelIsotherm({ type: 'xlsx', path: conflict }), /精度文本冲突/);
      const mapped = await readExcelIsotherm({
        type: 'xlsx',
        path: conflict,
        mapping: {
          sheet: sheet.name,
          firstRow: 3,
          lastRow: 4,
          branch: 'desorption',
          pressureColumn: 'C',
          uptakeColumn: 'D',
          gas: 'N2',
          temperatureK: 77.3,
          uptakeUnit: 'mmol/g',
        },
      });
      assert.equal(mapped.rows[0].pp0, 0.25);
      assert.equal(mapped.locator.branch, 'desorption');
      for (const absolutePressureColumn of ['C', 'D', 'B']) {
        await assert.rejects(
          readExcelIsotherm({
            type: 'xlsx',
            path: conflict,
            mapping: {
              sheet: sheet.name,
              firstRow: 3,
              lastRow: 4,
              pressureColumn: 'C',
              uptakeColumn: 'D',
              absolutePressureColumn,
              branch: { column: 'B', adsorption: 'adsorption', desorption: 'desorption' },
              gas: 'N2',
              temperatureK: 77.3,
              uptakeUnit: 'mmol/g',
            },
          }),
          /列映射/,
        );
      }
      assert.equal(mapped.locator.firstRow, 3);
      assert.ok(repeat.artifacts.some((a: { path: string }) => a.path === repeat.reportExcel));
      const fromPdf = JSON.parse(
        String(
          await reportTool.execute!(
            {
              action: 'export',
              source: { type: 'pdf', path: pdf },
              output: { formats: ['xlsx'] },
            },
            {} as never,
          ),
        ),
      );
      assert.deepEqual(fromPdf.exportErrors, {});
      assert.equal(fromPdf.pointCount, 24);
      assert.equal(fromPdf.desorptionCount, 24);
      assert.equal(fromPdf.artifacts.length, 1);
      assert.equal(original.isotherm.branches.adsorption.length, 0);
      const module = createRequire(resolve('corax/package.json')).resolve(
        'pdfjs-dist/legacy/build/pdf.mjs',
      );
      const { getDocument } = await import(pathToFileURL(module).href);
      const task = getDocument({ data: new Uint8Array(await readFile(partial.reportPdf)) });
      try {
        const content = await (await (await task.promise).getPage(1)).getTextContent();
        const text = content.items
          .map((item: { str?: string }) => item.str)
          .join(' ')
          .replace(/\s+/g, ' ');
        for (const expected of ['Adsorption points 0', 'Desorption points 24'])
          assert.ok(text.includes(expected), text);
      } finally {
        await task.destroy();
      }
    } finally {
      if (oldConfig === undefined) delete process.env.AUTO_AGENT_CONFIG;
      else process.env.AUTO_AGENT_CONFIG = oldConfig;
      if (oldRoot === undefined) delete process.env.AUTO_AGENT_PROJECT_ROOT;
      else process.env.AUTO_AGENT_PROJECT_ROOT = oldRoot;
      await rm(isolated, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('PDF table measurements and source pages survive Excel export', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'report-xlsx-'));
  try {
    const report = parseReportPages([
      { page: 1, lines: ['SiCOPE'] },
      {
        page: 3,
        lines: [
          '等温线表格报告',
          '相对压力 绝对压力 (mmHg) 吸附量 (cm³/g STP) 耗时 饱和压力 (mmHg)',
          '0.05 38 11.251 00:10 760',
          '0.2 152 30.003 00:20 760',
        ],
      },
    ]);
    const output = await exportExcel(
      dir,
      {
        kind: 'PDF',
        sha256: 'fixture',
        unit: 'cm3(STP)/g',
        points: report.points.map((p) => ({ ...p, branch: 'unknown' })),
      },
      [],
    );
    assert.ok(output.reportExcel, output.excelExportError);
    const book = new (createRequire(resolve('corax/package.json'))('exceljs').Workbook)();
    await book.xlsx.readFile(output.reportExcel);
    const sheet = book.getWorksheet('PDF提取点');
    assert.equal(sheet.rowCount, 3);
    assert.deepEqual(sheet.getRow(2).values.slice(3), [0.05, 11.251, '0.05', '11.251', 3, 38]);
    assert.deepEqual(sheet.getRow(3).values.slice(3), [0.2, 30.003, '0.2', '30.003', 3, 152]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('Qt SAM calculation inputs and raw CSV preserve distinct low pressures and measured uptake', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'sam-precision-'));
  try {
    const path = join(dir, 'fixture.SAM');
    const points = [
      { PointType: 0, PP0: 0, Q: 0 },
      { PointType: 0, PP0: 7.249144526054463e-7, Q: 10.570592128661195 },
      { PointType: 0, PP0: 1.1496321531366669e-6, Q: 21.140402806833997 },
      { PointType: 1, PP0: 0.9991234567891234, Q: 39.91234567891234 },
    ];
    const payload = Buffer.from(
      JSON.stringify({
        'analysis conditions': {
          'adsorptive properties': { mnemonic: 'N2' },
          'p0 and temperature options': { temperature: -195.85 },
        },
        'analysis data': points,
      }),
      'utf16le',
    ).swap16();
    const header = Buffer.alloc(8);
    header.writeUInt32BE(payload.length, 4);
    for (const [status, reason] of [
      [0x1040, /Climber/],
      [0, /无法确认/],
    ] as const) {
      header.writeInt32BE(status);
      await writeFile(path, Buffer.concat([header, payload]));
      await assert.rejects(readSamIsotherm(path, 'cm3(STP)/g'), reason);
    }
    header.writeInt32BE(0x2040);
    await writeFile(path, Buffer.concat([header, payload]));
    const source = await readSamIsotherm(path, 'cm3(STP)/g');
    assert.deepEqual(
      isothermSchema.parse(source.isotherm).branches.adsorption,
      points.slice(1, 3).map((p) => ({ pp0: p.PP0, uptake: p.Q })),
    );
    const csv = await readFile(await exportSamPoints(dir, source), 'utf8');
    assert.deepEqual(
      csv
        .trim()
        .split('\r\n')
        .slice(1)
        .map((line) => line.split(',')),
      points.map((p, i) => [
        String(i + 1),
        p.PointType === 0 ? 'adsorption' : 'desorption',
        String(p.PP0),
        String(p.Q),
      ]),
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const synthetic = () =>
  parseKernel(
    Uint8Array.from(
      new TextEncoder()
        .encode(
          [
            'N2(77K), Carbon Slit Pores, NLDFT;0',
            '2,4,8',
            '4,0,0',
            '0.001,0,0',
            '0.01,0,0',
            '0.1,0,0',
            '0.9,4,0.5',
            '0.9,8,1',
            '0.9,9,4',
            '0.9,10,12',
          ].join('\n'),
        )
        .reverse(),
      (b) => b ^ 71,
    ),
  );

test('G12 decoding aligns the offset response rows and NNLS recovers two known pore contributions', async () => {
  const kernel = synthetic();
  assert.deepEqual(kernel.widths, [4, 8]);
  const points = [2.75, 5.5, 10.5, 23].map((q, i) => ({
    pp0: kernel.pressures[i],
    uptake: q * 22.414,
  }));
  const result = await fitNldft(kernel, points, { lambda: 0 });
  assert.equal(result.converged, true);
  assert.ok(result.rmse < 0.002);
  assert.ok(Math.abs(result.distribution[0].poreVolumeCm3G - 0.5) < 0.0001);
  assert.ok(Math.abs(result.distribution[1].poreVolumeCm3G - 1.5) < 0.0001);
  assert.ok(Math.abs(result.totalPoreVolumeCm3G - 2) < 0.0001);
});

test('report extraction does not confuse an early pressure rollback or HK results with desorption', () => {
  const pressures = [0.000008, 0.000006, 0.03, 0.6, 0.99, 0.9, 0.8, 0.7];
  const report = parseReportPages([
    {
      page: 1,
      lines: [
        'SiCOPE',
        '分析口1',
        '样品名称：样品 A',
        '文件路径：E:/SiCOPE/A_',
        'Port1.SAM',
        '测试气体： N2',
        '测试温度： -195.850 ℃',
        '概要报告',
        'BET比表面积： 1521.4283 m²/g',
      ],
    },
    {
      page: 3,
      lines: [
        '等温线表格报告',
        '吸附量 (cm³/g STP)',
        '01:25 760.00',
        ...pressures.map((p, i) => `${p} ${p * 760} ${i + 1} 02:00 760`),
      ],
    },
    { page: 7, lines: ['Horvath-Kawazoe 报告', '0.4 304 20 02:00 760'] },
  ]);
  assert.equal(report.sample.sam, 'E:/SiCOPE/A_Port1.SAM');
  assert.equal(report.sample.temperatureK, 77.3);
  assert.equal(report.summaryMetrics[0].value, 1521.4283);
  assert.equal(report.rejectedRows, 1);
  assert.deepEqual(
    report.branches.adsorption.map((p) => p.pp0),
    pressures.slice(0, 5),
  );
  assert.deepEqual(
    report.branches.desorption.map((p) => p.pp0),
    pressures.slice(5),
  );
});

test('isolated desorption retains its highest-pressure point and verified units are normalized', () => {
  const report = parseReportPages([
    { page: 1, lines: ['SiCOPE'] },
    {
      page: 2,
      lines: [
        '等温线表格报告',
        '样品:脱附',
        '吸附量 (mmol/g)',
        '0.8 608 1 01:00 760',
        '0.7 532 0.8 02:00 760',
        '0.6 456 0.7 03:00 760',
        '0.5 380 0.6 04:00 760',
      ],
    },
    { page: 3, lines: ['等温线表格报告', '吸附量 (cm³/g)', '0.4 304 0.5 05:00 760'] },
  ]);
  assert.equal(report.branchSource, 'labeled-desorption');
  assert.deepEqual(report.branches.adsorption, []);
  assert.deepEqual(
    report.branches.desorption.map((p) => p.pp0),
    [0.8, 0.7, 0.6, 0.5],
  );
  assert.equal(report.branches.desorption[0].uptake, 22.414);
  assert.deepEqual(report.unverifiedUnitPages, [3]);
  assert.equal(report.rejectedRows, 1);
});

const pdfPath = process.env.SICOPE_REPORT_FIXTURE;
test('an explicitly adsorption-only table does not acquire a desorption branch from a pressure reversal', () => {
  const points = [0.1, 0.4, 0.85, 0.79, 0.7, 0.6];
  const report = parseReportPages([
    { page: 1, lines: ['SiCOPE'] },
    {
      page: 2,
      lines: [
        '等温线表格报告',
        'N2:吸附',
        '吸附量 (cm³/g STP)',
        ...points.map((p, index) => `${p} ${p * 760} ${index + 1} 01:00 760`),
      ],
    },
  ]);
  assert.equal(report.branchSource, 'unknown');
  assert.equal(report.points.length, 6);
  assert.deepEqual(report.branches, { adsorption: [], desorption: [] });
});
const projectRoot = resolve(import.meta.dirname, '../../corax');

test('OPT refuses pressure-only fits outside pore transition coverage', async () => {
  const kernel = await loadModel('model001', projectRoot);
  const high = kernel.pressures.filter((p) => p > Math.max(...kernel.transitions));
  await assert.rejects(
    fitNldft(
      kernel,
      high.map((pp0, i) => ({ pp0, uptake: i + 30 })),
      { pointSelection: 'opt', lambda: 100 },
    ),
    /跃迁边界/,
  );
  const lowKernel = await loadModel('model003', projectRoot);
  const low = lowKernel.pressures.filter((p) => p < Math.min(...lowKernel.transitions));
  await assert.rejects(
    fitNldft(
      lowKernel,
      low.map((pp0, i) => ({ pp0, uptake: i + 30 })),
      { pointSelection: 'opt', lambda: 100 },
    ),
    /跃迁边界/,
  );
});

test('BJH counts the last eligible adsorption point in the desorption query', async () => {
  const [result] = await calculateIsotherm(
    {
      gas: 'N2',
      temperatureK: 77.3,
      uptakeUnit: 'cm3(STP)/g',
      branches: {
        adsorption: [
          { pp0: 0.99, uptake: 300 },
          { pp0: 0.9998, uptake: 310 },
        ],
        desorption: [
          { pp0: 0.9, uptake: 220 },
          { pp0: 0.8, uptake: 150 },
          { pp0: 0.2, uptake: 100 },
        ],
      },
    },
    { bjh: [{ branch: 'desorption', minPP0: 0.75 }] },
    undefined,
    projectRoot,
  );
  assert.ok(result.model === 'BJH' && result.error === undefined);
  assert.equal(result.fitPointCount, 3);
  assert.equal(result.measuredPointCount, 2);
  assert.equal(result.distribution[0].highPP0, 0.99);
});

test('BJH retains pressure reversals as diagnostics and uses absolute changes in liquid volume', () => {
  const run = (uptake: number[]) =>
    fitBjh(
      uptake.map((q, i) => ({ pp0: [0.99, 0.9, 0.8, 0.7][i], uptake: q })),
      { branch: 'desorption' },
      0.0015468,
      0.953,
    );
  assert.equal(run([300, 100, 350, 320]).reversedSteps, 1);
  assert.equal(
    run([300, 100, 150, 90]).totalPoreVolumeCm3G,
    run([300, 100, 50, 110]).totalPoreVolumeCm3G,
  );
  const result = run([300, 220, 221, 100]);
  assert.equal(result.reversedSteps, 1);
  assert.ok(result.warnings.some((warning) => warning.includes('反向波动')));
});

test('supplement PDF includes reported, blocked and pending requests beside a completed result', async () => {
  const report = {
    ...parseReportPages([{ page: 1, lines: ['SiCOPE', '样品名称: Test'] }]),
    sha256: 'a'.repeat(64),
  };
  const [bet, bjh] = await calculateIsotherm(
    {
      gas: 'N2',
      temperatureK: 77.3,
      uptakeUnit: 'cm3(STP)/g',
      branches: {
        adsorption: [
          { pp0: 0.1, uptake: 2 },
          { pp0: 0.2, uptake: 3 },
        ],
        desorption: [],
      },
    },
    { bet: {}, bjh: [{ branch: 'desorption' }] },
    undefined,
    projectRoot,
  );
  assert.equal(bet.error, undefined);
  const dir = await mkdtemp(join(tmpdir(), 'report-outcomes-'));
  try {
    const path = await exportSupplementPdf(
      dir,
      report,
      [bet, bjh],
      undefined,
      [
        { target: 'bet', status: 'calculate' },
        { target: 'bjh_adsorption', status: 'reported' },
        { target: 'bjh_desorption', status: 'blocked', reason: 'Missing desorption measurements.' },
        {
          target: 'nldft',
          status: 'needs_model',
          reason: '请按已确认的材料、孔形及分支选择模型核。',
        },
      ],
      'en',
    );
    const pdfModule = createRequire(join(projectRoot, 'package.json')).resolve(
      'pdfjs-dist/legacy/build/pdf.mjs',
    );
    const { getDocument } = await import(pathToFileURL(pdfModule).href);
    const task = getDocument({ data: new Uint8Array(await readFile(path)) });
    try {
      const pdf = await task.promise;
      const content = await (await pdf.getPage(1)).getTextContent();
      const text = content.items.map((item: { str?: string }) => item.str ?? '').join(' ');
      assert.match(text, /BET: completed/);
      assert.match(text, /BJH adsorption: reported/);
      assert.match(text, /BJH desorption: blocked \| Missing desorption measurements/);
      assert.match(text, /NLDFT: model required \| Choose a model kernel/);
      assert.match(text, /No usable desorption data points/);
      const details = await (await pdf.getPage(2)).getTextContent();
      const detailsText = details.items.map((item: { str?: string }) => item.str ?? '').join(' ');
      assert.match(detailsText, /Only two points were fitted/);
    } finally {
      await task.destroy();
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const nitrogenIsotherm = isothermSchema.parse({
  gas: 'N2',
  temperatureK: 77.3,
  uptakeUnit: 'cm3(STP)/g',
  branches: {
    adsorption: [
      { pp0: 0.1, uptake: 2 },
      { pp0: 0.2, uptake: 3 },
    ],
  },
});

test('independent calculations reject invalid units, point values and options at runtime', async () => {
  const invalidUnit = { ...nitrogenIsotherm, uptakeUnit: 'mol/g' };
  await assert.rejects(
    calculateIsotherm(
      invalidUnit as unknown as typeof nitrogenIsotherm,
      { bet: {} },
      undefined,
      projectRoot,
    ),
    /uptakeUnit/,
  );
  await assert.rejects(
    calculateIsotherm(
      {
        ...nitrogenIsotherm,
        branches: { adsorption: [{ pp0: 0.1, uptake: Infinity }], desorption: [] },
      },
      { bet: {} },
      undefined,
      projectRoot,
    ),
    /uptake/,
  );
  await assert.rejects(
    calculateIsotherm(nitrogenIsotherm, { bet: { crossSectionNm2: -1 } }, undefined, projectRoot),
    /crossSectionNm2/,
  );
});

test('BET suppresses area for a negative monolayer capacity while retaining fit diagnostics', async () => {
  const [result] = await calculateIsotherm(
    {
      ...nitrogenIsotherm,
      branches: {
        adsorption: [
          { pp0: 0.1, uptake: 0.1 },
          { pp0: 0.2, uptake: 10 },
        ],
        desorption: [],
      },
    },
    { bet: {} },
    undefined,
    projectRoot,
  );
  assert.ok(result.model === 'BET' && 'areaM2G' in result);
  assert.equal(result.status, 'invalid');
  assert.equal(result.areaM2G, null);
  assert.ok(result.qm! < 0);
  assert.ok(result.warnings.some((warning) => warning.includes('单层吸附量')));
});

test('ADS lookup distinguishes missing temperature matches from ambiguous candidates', async () => {
  const data = { ...nitrogenIsotherm, temperatureK: 295 };
  await assert.rejects(
    calculateIsotherm(data, { bet: {} }, undefined, projectRoot),
    (error: Error) => {
      assert.match(error.message, /295 K 匹配的内置 \.ADS/);
      assert.doesNotMatch(error.message, /请确认 adsId|nitrogen\.ADS|nitrogen2\.ADS/);
      return true;
    },
  );
  await assert.rejects(
    calculateIsotherm(data, { bet: {}, adsId: 'nitrogen.ADS' }, undefined, projectRoot),
    /标称温度与实验不匹配/,
  );
});

test('independent BET uses matching argon properties and diagnoses a two-point fit', async () => {
  const data = isothermSchema.parse({
    gas: 'Ar',
    temperatureK: 87.29,
    uptakeUnit: 'mmol/g',
    branches: {
      adsorption: [
        { pp0: 0.1, uptake: 2 },
        { pp0: 0.2, uptake: 3 },
      ],
    },
  });
  const [result] = await calculateIsotherm(data, { bet: {} }, undefined, projectRoot);
  assert.equal(result.model, 'BET');
  assert.ok('areaM2G' in result);
  assert.equal(result.properties.id, 'arlar.ADS');
  assert.equal(result.crossSectionNm2, 0.142);
  assert.equal(result.selected[0].uptake, 44.828);
  assert.equal(result.fitPointCount, 2);
  assert.equal(result.betsiEnabled, false);
  assert.ok(result.warnings.some((warning) => warning.includes('两个拟合点')));
  const [mismatch] = await calculateIsotherm(
    data,
    { nldft: [{ modelId: 'model001' }] },
    undefined,
    projectRoot,
  );
  assert.ok('error' in mismatch);
  assert.match(mismatch.error!, /气体或温度/);
  await assert.rejects(
    calculateIsotherm(
      { ...data, gas: 'CO2', temperatureK: 298.15 },
      { bet: {} },
      undefined,
      projectRoot,
    ),
    /CO2-298\.15K\.ADS.*co2_25\.ADS|co2_25\.ADS.*CO2-298\.15K\.ADS/,
  );
});

test('all bundled G12 models resolve by ID and pass integrity and response checks', async () => {
  assert.equal(modelIds.length, 15);
  for (const id of modelIds) {
    const kernel = await loadModel(id, projectRoot);
    assert.ok(kernelResponse(kernel, kernel.pressures[0]).every(Number.isFinite), id);
  }
});

test('printed SAM paths stay internal to PDF matching', { skip: !pdfPath }, async () => {
  const path = pdfPath!;
  const printed = (await readReport(path)).sample.sam;
  assert.ok(printed);
  const source = { type: 'pdf' as const, path };
  for (const action of ['inspect', 'evidence', 'get_points'] as const) {
    const request =
      action === 'get_points'
        ? { action, source }
        : { action, source: { ...source, expectedSamName: printed.split(/[\\/]/).at(-1) } };
    const result = JSON.parse(
      String(await reportTool.execute!(reportInput.parse(request), {} as never)),
    );
    assert.ok(result.sample);
    assert.equal('sam' in result.sample, false);
    assert.equal(JSON.stringify(result).includes(printed), false);
  }
});

test(
  'local SiCOPE PDF and built-in G12 model: parse, BET parity and independent NLDFT',
  { skip: !pdfPath },
  async () => {
    const report = await readReport(pdfPath!);
    assert.equal(report.points.length, 73);
    assert.equal(report.branches.adsorption.length, 50);
    assert.equal(report.branches.desorption.length, 23);
    const results = await calculateIsotherm(
      { ...report.sample, branches: report.branches, uptakeUnit: 'cm3(STP)/g' },
      {
        bet: {},
        nldft: [{ modelId: 'model001' }],
        bjh: [{ branch: 'adsorption' }, { branch: 'desorption' }],
      },
      undefined,
      projectRoot,
    );
    const bet = results[0];
    const fit = results.find((result) => result.model === 'NLDFT');
    const ads = results.find((result) => result.model === 'BJH' && result.branch === 'adsorption');
    const des = results.find((result) => result.model === 'BJH' && result.branch === 'desorption');
    assert.ok(bet.model === 'BET' && 'areaM2G' in bet && fit && 'distribution' in fit);
    assert.ok(
      ads?.model === 'BJH' &&
        'totalAreaM2G' in ads &&
        des?.model === 'BJH' &&
        'totalAreaM2G' in des,
    );
    assert.ok(Math.abs(ads.totalAreaM2G - 193.4129) < 0.001);
    assert.ok(Math.abs(des.totalAreaM2G - 157.8203) < 0.001);
    assert.equal(des.sharedTurningPoint, true);
    assert.equal(bet.properties.id, 'nitrogen.ADS');
    assert.equal(fit.kernel.configuration.geometry, 'Slit');
    assert.ok(Math.abs(bet.areaM2G! - 1521.4283) < 0.001);
    assert.ok(bet.c! < 0);
    assert.equal(bet.status, 'warning');
    assert.equal(bet.selected.length, 10);
    assert.ok(bet.selected.every((point) => 'page' in point));
    assert.ok(fit.converged);
    assert.ok(fit.rmse < 50, String(fit.rmse));
    assert.ok(fit.distribution.every((bin) => bin.poreVolumeCm3G >= 0));
    assert.ok(fit.totalPoreVolumeCm3G > 0);
    assert.ok(Math.abs(fit.poreBands.at(-1)!.cumulativeCm3G - fit.totalPoreVolumeCm3G) < 1e-10);
    console.log(
      JSON.stringify({
        bet: bet.areaM2G,
        c: bet.c,
        nldft: {
          lambda: fit.lambda,
          rmse: fit.rmse,
          poreVolume: fit.totalPoreVolumeCm3G,
          selection: fit.selection,
        },
      }),
    );
  },
);

const pcPath = process.env.SICOPE_PC_FIXTURE;
const regressionPdf = process.env.SICOPE_REGRESSION_PDF;
test(
  'report-to-report uses original fit rows and exports only freshly computed models',
  { skip: !regressionPdf },
  async () => {
    const dir = await mkdtemp(join(tmpdir(), 'recalc-'));
    const oldConfig = process.env.AUTO_AGENT_CONFIG,
      oldRoot = process.env.AUTO_AGENT_PROJECT_ROOT;
    try {
      process.env.AUTO_AGENT_CONFIG = join(dir, 'config.json');
      process.env.AUTO_AGENT_PROJECT_ROOT = projectRoot;
      await writeFile(process.env.AUTO_AGENT_CONFIG, JSON.stringify({ dataDir: dir }));
      const source = { type: 'pdf' as const, path: regressionPdf! };
      const original = { useReportPoints: true };
      const out = JSON.parse(
        String(
          await reportTool.execute!(
            {
              action: 'export',
              source,
              calculations: {
                bet: original,
                langmuir: original,
                tplot: { ...original, thickness: 'harkins-jura' },
                bjh: [{ branch: 'adsorption' }, { branch: 'desorption' }],
              },
              output: { formats: ['pdf', 'xlsx'], language: 'en' },
            },
            {} as never,
          ),
        ),
      );
      assert.deepEqual(out.exportErrors, {});
      const [bet, lang, t, ads, des] = out.comparison;
      assert.deepEqual([bet.fitPointCount, lang.fitPointCount, t.fitPointCount], [10, 34, 8]);
      assert.match(bet.selectionDescription, /沿用原报告选点（10 点/);
      for (const [value, reference] of [
        [bet.areaM2G, 322.0761],
        [bet.areaErrorM2G, 2.5925],
        [lang.areaM2G, 1470.5665],
        [lang.areaErrorM2G, 253.8409],
        [t.externalAreaM2G, 306.9307],
        [ads.totalAreaM2G, 280.5048],
        [des.totalAreaM2G, 283.0491],
      ])
        assert.ok(Math.abs(value - reference) < 0.001, `${value} vs ${reference}`);
      assert.ok(Math.abs(t.microporeVolumeCm3G - 0.006576) < 1e-6);
      const book = new (createRequire(resolve('corax/package.json'))('exceljs').Workbook)();
      await book.xlsx.readFile(out.reportExcel);
      assert.equal(book.getWorksheet('计算结果').rowCount, 6);
      assert.equal(book.getWorksheet('计算结果').getCell('C2').value, '吸附支');
      assert.match(
        JSON.stringify(book.getWorksheet('概要报告').getSheetValues()),
        /沿用原报告选点/,
      );
      assert.equal(book.getWorksheet('原表2 BET 原报告数据'), undefined);
      assert.ok(Math.abs(book.getWorksheet('计算结果').getCell('H3').value - 1470.5665) < 0.001);
      assert.equal((await readFile(out.reportPdf)).subarray(0, 5).toString(), '%PDF-');
    } finally {
      if (oldConfig === undefined) delete process.env.AUTO_AGENT_CONFIG;
      else process.env.AUTO_AGENT_CONFIG = oldConfig;
      if (oldRoot === undefined) delete process.env.AUTO_AGENT_PROJECT_ROOT;
      else process.env.AUTO_AGENT_PROJECT_ROOT = oldRoot;
      await rm(dir, { recursive: true, force: true });
    }
  },
);
const modelReferences = process.env.SICOPE_MODEL_REFERENCE_DIR;
test(
  'three SiCOPE exports: BJH bins and OPT fits with the printed regularization match references',
  { skip: !modelReferences },
  async () => {
    const files = await readdir(modelReferences!);
    for (const [tag, modelId, thickness] of [
      ['Halsey', 'model001', 'halsey'],
      ['Harkins', 'model002', 'harkins-jura'],
      ['Broekhoff', 'model003', 'broekhoff-de-boer'],
    ] as const) {
      const file = files.find((f) => f.includes(tag) && /\.pdf$/i.test(f));
      assert.ok(file);
      const report = await readReport(join(modelReferences!, file));
      const lambda = Number(
        /正则化参数：\s*([\d.]+)/.exec(
          report.printed.dftSettings.find((f) => f.text.includes('正则化参数'))!.text,
        )?.[1],
      );
      assert.equal(lambda, 100);
      const [ads, des, fit, scan] = await calculateIsotherm(
        { ...report.sample, branches: report.branches, uptakeUnit: 'cm3(STP)/g' },
        {
          bjh: [
            { branch: 'adsorption', thickness },
            { branch: 'desorption', thickness },
          ],
          nldft: [{ modelId, lambda }, { modelId }],
        },
        undefined,
        projectRoot,
      );
      for (const [i, branch] of [ads, des].entries()) {
        assert.ok(branch.model === 'BJH' && branch.error === undefined);
        const ref = report.printed.tables.filter((t) => t.kind === 'bjh')[i];
        assert.equal(branch.distribution.length, ref.rows.length);
        for (const [j, b] of branch.distribution.entries()) {
          const [range, avg, dv, cv, da, ca] = ref.rows[j];
          const [hi, lo] = range.split(' – ').map(Number);
          for (const [actual, expected, tolerance] of [
            [b.highDiameterNm * 10, hi, 0.06],
            [b.lowDiameterNm * 10, lo, 0.06],
            [b.diameterNm * 10, +avg, 0.06],
            [b.poreVolumeCm3G, +dv, 2e-6],
            [b.cumulativeCm3G, +cv, 2e-6],
            [b.areaM2G, +da, 0.003],
            [b.cumulativeAreaM2G, +ca, 0.004],
          ])
            assert.ok(
              Math.abs(actual - expected) < tolerance,
              `${tag} ${i} bin ${j}: ${actual} vs ${expected}`,
            );
        }
      }
      assert.ok(fit.model === 'NLDFT' && fit.error === undefined && 'totalAreaM2G' in fit);
      const bins = report.printed.tables.find((t) => t.kind === 'dft-bins')!.rows,
        curve = report.printed.tables.find((t) => t.kind === 'dft-fit')!.rows;
      const rmse = Number(
        /：\s*([\d.]+)/.exec(
          report.printed.dftSettings.find((f) => f.text.includes('拟合标准差'))!.text,
        )![1],
      );
      assert.equal(fit.pointSelection, 'opt');
      assert.equal(fit.lambda, 100);
      assert.ok(scan.model === 'NLDFT' && scan.error === undefined && 'scan' in scan && scan.scan);
      assert.equal(scan.scan.leastSquaresLogLambda, 2);
      assert.equal(scan.selection, 'opt-combined');
      assert.equal(scan.candidates.length, 14);
      assert.equal(scan.lambda, lambda);
      assert.equal(
        scan.scan.curveLogLambda,
        { model001: Math.log10(0.2), model002: -0.5, model003: 0 }[modelId],
      );
      assert.deepEqual(scan.fit, fit.fit);
      assert.deepEqual(scan.distribution, fit.distribution);
      assert.equal(scan.lambda, 10 ** scan.scan.logLambda);
      const repeated = await fitNldft(
        await loadModel(modelId, projectRoot),
        report.branches.adsorption,
        { pointSelection: 'opt', lambda: scan.lambda },
      );
      assert.equal(repeated.rmse, scan.rmse);
      const at2 = fit.distribution.find((p) => p.widthAngstrom === 20);
      assert.ok(at2);
      assert.equal(
        fit.poreBands.find((b) => b.maxWidthNm === 2)?.cumulativeCm3G,
        at2.cumulativeCm3G,
      );
      assert.ok(
        Math.abs(fit.poreBands.reduce((s, b) => s + b.volumeCm3G, 0) - fit.totalPoreVolumeCm3G) <
          1e-12,
      );
      assert.equal(fit.fit.length, curve.length);
      assert.equal(fit.distribution.length, bins.length);
      assert.ok(Math.abs(fit.rmse - rmse) < 0.002);
      assert.ok(Math.abs(fit.totalPoreVolumeCm3G - Number(bins.at(-1)![1])) < 0.00002);
      assert.ok(Math.abs(fit.totalAreaM2G - Number(bins.at(-1)![3])) < 0.2);
      for (const [j, p] of fit.fit.entries()) {
        assert.ok(Math.abs(p.pp0 - Number(curve[j][0])) < 5.1e-10);
        assert.ok(Math.abs(p.fitted - Number(curve[j][2])) < 0.04);
      }
      assert.ok(
        report.printed.tables.some(
          (t) => t.kind === 'langmuir' && t.rows.length === 49 && t.headers[2].startsWith('p/Q'),
        ),
      );
    }
  },
);
test(
  'PC-C supplement leaves reported items alone and blocks missing desorption',
  { skip: !pcPath },
  async () => {
    const report = await readReport(pcPath!);
    const [originalBet] = await calculateIsotherm(
      { ...report.sample, branches: report.branches, uptakeUnit: 'cm3(STP)/g' },
      { bet: { useReportPoints: true } },
      undefined,
      projectRoot,
    );
    assert.ok(originalBet.model === 'BET' && originalBet.error === undefined);
    assert.equal(originalBet.fitPointCount, 5);
    assert.ok(Math.abs(originalBet.areaM2G! - 1786.7436) < 0.001);
    const { plan, options } = await planSupplement(
      report,
      ['bet', 'bjh_adsorption', 'bjh_desorption', 'nldft'],
      {},
      undefined,
      projectRoot,
    );
    assert.deepEqual(
      plan.map(({ status }) => status),
      ['reported', 'reported', 'blocked', 'needs_model'],
    );
    assert.deepEqual(options.nldft, undefined);
    assert.ok(plan[3].candidates?.some(({ modelId }) => modelId === 'model001'));
    assert.ok(!plan[3].candidates?.some(({ modelId }) => modelId === 'model102'));
    const results = await calculateIsotherm(
      { ...report.sample, branches: report.branches, uptakeUnit: 'cm3(STP)/g' },
      {
        bet: { betsi: {} },
        bjh: [{ branch: 'desorption' }],
        nldft: [{ modelId: 'model001', minPP0: 0.01, maxPP0: 0.9933, pointSelection: 'measured' }],
      },
      undefined,
      projectRoot,
    );
    const [bet, des, fit] = results;
    assert.ok(bet.model === 'BET' && 'areaM2G' in bet && bet.betsiEnabled);
    assert.ok(Math.abs(bet.areaM2G! - 1786.7436) < 0.001);
    assert.match(des.error!, /脱附/);
    assert.ok(fit.model === 'NLDFT' && 'poreBands' in fit && fit.poreBands);
    assert.deepEqual(
      fit.poreBands.map((b) => b.maxWidthNm),
      [0.7, 1, 2, 5, 10, 50, null],
    );
    assert.ok(Math.abs(fit.poreBands[2].volumeCm3G - 0.2870779) < 0.0001);
    const dir = await mkdtemp(join(tmpdir(), 'report-supplement-'));
    try {
      const path = await exportSupplementPdf(dir, report, results);
      const bytes = await readFile(path);
      assert.equal(bytes.subarray(0, 5).toString(), '%PDF-');
      assert.ok((await readReport(path)).sample);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
test('summary continuation and HK detail preserve lengths and differential units as printed', () => {
  const r = parseReportPages([
    { page: 1, lines: ['SiCOPE'] },
    {
      page: 2,
      lines: [
        '孔径 孔径',
        '吸附平均孔径 (4V/A by BET)：16.584 Å',
        'BJH 吸附平均孔宽度：28.729 Å',
        '中值孔径：0.4692 nm',
        '孔内总体积 <= 483.99 Å：0.51166 cm³/g',
      ],
    },
    {
      page: 9,
      lines: ['Horvath-Kawazoe 报告 报告', '最大孔体积：0.524341 cm³/g', '中值孔径：4.692 Å'],
    },
    {
      page: 10,
      lines: [
        'Horvath-Kawazoe 报告',
        '绝对 相对 吸附量 孔宽 (Å) 累积孔体积 微分孔体积',
        '压力 压力 (cm³/g STP) (cm³/g) (cm³/g·Å)',
        '0.00629 0.000008184 21.76985 4.026 0.0337 0.0084',
      ],
    },
  ]);
  assert.deepEqual(
    r.summaryMetrics.map((m) => [m.value, m.unit]),
    [
      [16.584, 'Å'],
      [28.729, 'Å'],
      [0.4692, 'nm'],
      [0.51166, 'cm³/g'],
    ],
  );
  assert.match(r.summaryMetrics[3].label, /483\.99 Å/);
  assert.deepEqual(
    r.hkMetrics.map((m) => [m.page, m.value, m.unit]),
    [
      [9, 0.524341, 'cm³/g'],
      [9, 4.692, 'Å'],
    ],
  );
  assert.equal(r.hkPoints[0].widthUnit, 'Å');
  assert.equal(r.hkPoints[0].differentialUnit, 'cm³/g·Å');
  assert.equal(r.points.length, 0);
});
test('long Excel cell can be read to completion using the returned cursor', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'cell-pages-'));
  try {
    const { Workbook } = createRequire(resolve('corax/package.json'))('exceljs');
    const wb = new Workbook();
    const text = '长文本'.repeat(9000);
    wb.addWorksheet('Data').getCell('A1').value = text;
    const path = join(dir, 'long.xlsx');
    await wb.xlsx.writeFile(path);
    let request: { path: string; sheet: string; range: string; offset?: number } | null = {
      path,
      sheet: 'Data',
      range: 'A1',
    };
    let joined = '',
      pages = 0;
    while (request) {
      const part = JSON.parse(String(await readExcelTool.execute!(request, {} as never)));
      joined += part.text;
      request = part.next;
      assert.ok(++pages <= 5);
    }
    assert.equal(JSON.parse(joined).value, text);
    assert.ok(pages > 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
