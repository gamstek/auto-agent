import type { calculateIsotherm } from '../calculate';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';

export async function reportPath(
  dir: string,
  sample: string | undefined,
  results: Awaited<ReturnType<typeof calculateIsotherm>>,
  extension: 'pdf' | 'xlsx',
) {
  const folder = join(dir, randomUUID());
  await mkdir(folder);
  const name = Array.from((sample ?? '').replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_').trim())
    .slice(0, 45)
    .join('')
    .replace(/[. ]+$/, '');
  const models = [...new Set(results.filter((r) => r.error === undefined).map((r) => r.model))];
  const hk = results.find((r) => r.model === 'HK' && r.error === undefined);
  const method = models.length === 1 ? models[0] : '';
  const parameter =
    hk && 'interactionSource' in hk && hk.interactionSource === 'entered'
      ? `参数${hk.interactionParameter}`
      : '';
  const stem = [name, method, parameter, '分析报告'].filter(Boolean).join('_');
  return join(
    folder,
    `${/^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)\./i.test(stem) ? '_' : ''}${stem}.${extension}`,
  );
}
