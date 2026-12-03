import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { readLocalFile } from './local-file';
import type { Cell } from 'exceljs';

export function excelRange(ref: string) {
  const m = /^([A-Z]{1,3})([1-9]\d{0,6})(?::([A-Z]{1,3})([1-9]\d{0,6}))?$/i.exec(ref);
  if (!m) throw new Error('需要 A1 或 A1:D20 格式的区域。');
  const col = (s: string) =>
    [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
  const left = col(m[1]),
    top = +m[2],
    right = col(m[3] ?? m[1]),
    bottom = +(m[4] ?? m[2]);
  if (left > right || top > bottom || right > 16384 || bottom > 1048576)
    throw new Error('工作表区域越界。');
  return { left, top, right, bottom };
}

export async function openWorkbook(path: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const data = await readLocalFile(path, '.xlsx', 16 * 1024 * 1024);
  // Bound the declared expanded size before loading XML/shared strings.
  const bytes = Buffer.from(data);
  let end = bytes.length - 22;
  while (end >= Math.max(0, bytes.length - 65557) && bytes.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0 || bytes.readUInt32LE(end) !== 0x06054b50)
    throw new Error('不是受支持的 XLSX 压缩包。');
  const count = bytes.readUInt16LE(end + 10);
  let cursor = bytes.readUInt32LE(end + 16),
    size = 0;
  if (count > 4096) throw new Error('工作簿包含过多内部文件。');
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50)
      throw new Error('工作簿目录无效。');
    size += bytes.readUInt32LE(cursor + 24);
    if (size > 64 * 1024 * 1024) throw new Error('工作簿解压后过大。');
    cursor +=
      46 +
      bytes.readUInt16LE(cursor + 28) +
      bytes.readUInt16LE(cursor + 30) +
      bytes.readUInt16LE(cursor + 32);
  }
  const { Workbook }: typeof import('exceljs') = createRequire(import.meta.url)('exceljs');
  const workbook = new Workbook();
  await workbook.xlsx.load(
    data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer,
  );
  signal?.throwIfAborted();
  return { workbook, sha256: createHash('sha256').update(bytes).digest('hex') };
}
export function describeCell(c: Cell) {
  const v = c.value;
  if (v && typeof v === 'object' && ('formula' in v || 'sharedFormula' in v))
    return { address: c.address, formula: c.formula, result: v.result ?? null, format: c.numFmt };
  return {
    address: c.address,
    value: v instanceof Date ? v.toISOString() : v && typeof v === 'object' ? c.text : v,
    format: c.numFmt,
  };
}
