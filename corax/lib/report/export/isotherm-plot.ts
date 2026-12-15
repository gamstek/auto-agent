import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { Point } from '../isotherm';

type PlotSource = {
  sample?: string;
  sha256: string;
  unit: string;
  branches: Record<'adsorption' | 'desorption', Point[]>;
};
export async function drawIsotherm(source: PlotSource, scale: 'both' | 'linear' | 'log' = 'both') {
  const branches = source.branches;
  const points = [...branches.adsorption, ...branches.desorption];
  if (
    points.some(
      (p) => !Number.isFinite(p.pp0) || p.pp0 < 0 || !Number.isFinite(p.uptake) || p.uptake < 0,
    )
  )
    throw new Error('等温线存在无效坐标，请先核对数据。');
  const positive = points.filter((p) => p.pp0 > 0);
  if (new Set(positive.map((p) => p.pp0)).size < 2)
    throw new Error('双坐标图至少需要两个不同的正相对压力。');
  const { createCanvas }: typeof import('@napi-rs/canvas') = createRequire(import.meta.url)(
    '@napi-rs/canvas',
  );
  const width = scale === 'both' ? 1440 : 740;
  const canvas = createCanvas(width, 660),
    c = canvas.getContext('2d');
  c.fillStyle = 'white';
  c.fillRect(0, 0, width, 660);
  c.fillStyle = '#172638';
  c.font = '24px sans-serif';
  c.fillText(source.sample ?? 'Adsorption isotherm', 60, 45, width - 120);
  const min = Math.min(...positive.map((p) => p.pp0)),
    max = Math.max(...positive.map((p) => p.pp0)),
    ymax = Math.max(1e-15, ...points.map((p) => p.uptake));
  for (const log of scale === 'both' ? [false, true] : [scale === 'log']) {
    const x = log && scale === 'both' ? 805 : 95,
      y = 125,
      w = 555,
      h = 402;
    const px = (p: number) =>
      x +
      w * (log ? (Math.log10(p) - Math.log10(min)) / (Math.log10(max) - Math.log10(min)) : p / max);
    const py = (q: number) => y + h - (h * q) / ymax;
    c.fillStyle = '#172638';
    c.font = '19px sans-serif';
    c.fillText(log ? 'Log pressure scale' : 'Linear pressure scale', x, y - 42);
    c.font = '15px sans-serif';
    c.fillText(`Q (${source.unit})`, x, y - 15);
    for (let i = 0; i <= 4; i++) {
      const dy = y + h - (i * h) / 4;
      c.strokeStyle = '#d5dce2';
      c.beginPath();
      c.moveTo(x, dy);
      c.lineTo(x + w, dy);
      c.stroke();
      c.fillStyle = '#293746';
      c.textAlign = 'right';
      c.fillText(String(Number(((ymax * i) / 4).toPrecision(4))), x - 7, dy + 5);
      c.textAlign = 'center';
      const p = log
        ? 10 ** (Math.log10(min) + ((Math.log10(max) - Math.log10(min)) * i) / 4)
        : (max * i) / 4;
      c.fillText(String(Number(p.toPrecision(3))), x + (w * i) / 4, y + h + 23);
      c.textAlign = 'left';
    }
    c.strokeStyle = '#293746';
    c.strokeRect(x, y, w, h);
    c.fillText('P/P0', x + w / 2 - 16, y + h + 50);
    for (const branch of ['adsorption', 'desorption'] as const) {
      const color = branch === 'adsorption' ? '#a33728' : '#1a6590';
      c.strokeStyle = color;
      c.lineWidth = 2;
      c.setLineDash(branch === 'desorption' ? [7, 4] : []);
      c.beginPath();
      let started = false;
      for (const p of branches[branch]) {
        if (log && p.pp0 === 0) {
          started = false;
          continue;
        }
        if (started) c.lineTo(px(p.pp0), py(p.uptake));
        else c.moveTo(px(p.pp0), py(p.uptake));
        started = true;
      }
      c.stroke();
      c.setLineDash([]);
      for (const p of branches[branch]) {
        if (log && p.pp0 === 0) continue;
        c.beginPath();
        c.arc(px(p.pp0), py(p.uptake), 3, 0, 2 * Math.PI);
        c.fillStyle = 'white';
        c.fill();
        c.stroke();
      }
      c.fillStyle = color;
      c.fillText(
        `${branch}: ${branches[branch].length} pts`,
        x + (branch === 'desorption' ? 230 : 0),
        y + h + 84,
      );
    }
  }
  c.font = '14px monospace';
  c.fillStyle = '#405063';
  c.fillText(`Source SHA-256: ${source.sha256}`, 60, 642, width - 110);
  return canvas.encode('png');
}

export async function plotIsotherm(dataDir: string, source: PlotSource, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const { branches } = source;
  const bytes = await drawIsotherm(source);
  signal?.throwIfAborted();
  const dir = join(dataDir, 'workspace', 'report');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `isotherm-${randomUUID()}.png`);
  await writeFile(path, bytes, { flag: 'wx' });
  return JSON.stringify({
    sourceSha256: source.sha256,
    unit: source.unit,
    adsorptionCount: branches.adsorption.length,
    desorptionCount: branches.desorption.length,
    logExcludedZero: [...branches.adsorption, ...branches.desorption].filter((p) => p.pp0 === 0)
      .length,
    artifacts: [{ kind: 'file', path, label: '等温线（线性与半对数）.png' }],
  });
}
