import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, extname } from 'node:path';
import { readSamDocument, samStatusFamily } from '@auto-agent/sam-files/reader';
import { z } from 'zod';
import type { Point, UptakeUnit } from '../isotherm';
import { elapsedClock } from '../display';

const measuredSample = z.object({
  'sample name': z.string().optional(),
  'analysis conditions': z.object({
    'adsorptive properties': z.object({ mnemonic: z.string().trim().min(1) }),
    'p0 and temperature options': z.object({ temperature: z.number().gt(-273.15) }),
  }),
  'analysis data': z
    .array(
      z.object({
        PointType: z.union([z.literal(0), z.literal(1)]),
        PP0: z.number().min(0).max(1.1),
        Q: z.number().nonnegative(),
        P: z.unknown().optional(),
        P0: z.unknown().optional(),
        'Last Time': z.unknown().optional(),
      }),
    )
    .min(1)
    .max(4000),
});

export async function readSamIsotherm(path: string, uptakeUnit: UptakeUnit) {
  if (extname(path).toLowerCase() !== '.sam') throw new Error('需要含实测点的 .SAM 文件。');
  const { root, bytes, status } = await readSamDocument(path);
  const family = samStatusFamily(status ?? root.analysisStatus);
  if (family === 'g5') throw new Error('该 SAM 来自 Climber（G5），不能生成 SiCOPE 分析报告。');
  if (family !== 'g12')
    throw new Error('无法确认 SAM 来自 SiCOPE（G12），请核对源文件的产品标识。');
  if (
    status !== null &&
    root.analysisStatus != null &&
    samStatusFamily(root.analysisStatus) !== family
  )
    throw new Error('SAM 文件头与内容的产品标识不一致，请核对源文件。');
  const parsed = measuredSample.safeParse(root);
  if (!parsed.success)
    throw new Error(`SAM 实测字段缺失或不支持：${parsed.error.issues[0]?.path.join('.')}`);
  const data = parsed.data;
  const conditions = data['analysis conditions'];
  // Optional metadata in older files may be absent or have another type;
  // it must not prevent reading otherwise valid measured points.
  const mass = z.object({ 'sample mass': z.number().nonnegative() }).safeParse(root.mass);
  const port = z
    .union([z.number().int().nonnegative(), z.string().trim().min(1)])
    .safeParse(root.port);
  const completedAt = z.string().trim().min(1).safeParse(root.completed);
  const branches: { adsorption: Point[]; desorption: Point[] } = { adsorption: [], desorption: [] };
  const rows = data['analysis data'].map(
    ({ PointType, PP0: pp0, Q: uptake, P, P0, 'Last Time': last }, index) => {
      const branch = PointType === 0 ? 'adsorption' : 'desorption';
      // Keep zero-pressure baseline rows in the raw export, not in positive-pressure fits.
      if (pp0 > 0)
        branches[branch].push({
          pp0,
          uptake,
          ...(typeof P === 'number' ? { pressureMmHg: P } : {}),
        });
      return {
        row: index + 1,
        branch,
        pp0,
        uptake,
        pressureMmHg: typeof P === 'number' ? P : undefined,
        saturationMmHg: typeof P0 === 'number' ? P0 : undefined,
        elapsed: elapsedClock(root.started, last),
      };
    },
  );
  return {
    sample: data['sample name'],
    sampleMetadata: {
      massG: mass.success ? mass.data['sample mass'] : undefined,
      port: port.success ? String(port.data) : undefined,
      completedAt: completedAt.success ? completedAt.data : undefined,
    },
    measuredBranches: {
      adsorption: rows.filter((p) => p.branch === 'adsorption'),
      desorption: rows.filter((p) => p.branch === 'desorption'),
    },
    sha256: createHash('sha256').update(bytes).digest('hex'),
    rows,
    isotherm: {
      gas: conditions['adsorptive properties'].mnemonic,
      temperatureK: conditions['p0 and temperature options'].temperature + 273.15,
      uptakeUnit,
      branches,
    },
  };
}

export async function exportSamPoints(
  dataDir: string,
  source: Awaited<ReturnType<typeof readSamIsotherm>>,
) {
  const dir = join(dataDir, 'workspace', 'reports');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `isotherm-${source.sha256.slice(0, 12)}-${randomUUID()}.csv`);
  // Number's shortest round-trip decimal: display precision never feeds back into the data.
  const contents = [
    `source_row,branch,P/P0,Q (${source.isotherm.uptakeUnit})`,
    ...source.rows.map((p) => `${p.row},${p.branch},${p.pp0},${p.uptake}`),
  ].join('\r\n');
  await writeFile(path, contents + '\r\n', { flag: 'wx' });
  return path;
}
