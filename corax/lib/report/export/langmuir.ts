import type { fitLangmuir } from '../solvers/linear-models';

export function langmuirSelection(
  r: ReturnType<typeof fitLangmuir>,
  t: (zh: string, en: string) => string = (zh) => zh,
) {
  const s = r.selection;
  // Saved trials from earlier versions only recorded selectedWindow.
  if (!s) return [[t('采用区间', 'Window'), `${r.selectedWindow.join(' – ')} ${r.windowUnit}`]];
  const rows: string[][] = [];
  if (s.useReportPoints)
    rows.push([t('选点方式', 'Selection'), t('沿用原报告选点', 'Original report points')]);
  if (s.fitRange)
    rows.push([t('拟合范围', 'Fit range'), `${s.fitRange.join(' – ')} ${r.windowUnit}`]);
  if (s.isothermRangeMmHg && s.intersection)
    rows.push(
      [t('等温线范围', 'Isotherm range'), `${s.isothermRangeMmHg.join(' – ')} mmHg`],
      [t('区间交集', 'Intersection'), `${s.intersection.join(' – ')} mmHg`],
    );
  rows.push([t('实际选点压力', 'Selected pressure'), `${s.actualPressureMmHg.join(' – ')} mmHg`]);
  const reasons = {
    fit: t('拟合范围外', 'Outside fit range'),
    isotherm: t('等温线范围外', 'Outside isotherm range'),
    excluded: t('指定排除', 'Explicitly excluded'),
    report: t('原报告未选', 'Not selected in source'),
  };
  for (const [reason, label] of Object.entries(reasons)) {
    const indices = s.omitted.filter((p) => p.reason === reason).map((p) => p.point);
    const groups: string[] = [];
    for (let i = 0; i < indices.length; i++) {
      const first = indices[i];
      while (indices[i + 1] === indices[i] + 1) i++;
      groups.push(first === indices[i] ? String(first) : `${first}–${indices[i]}`);
    }
    for (let i = 0; i < groups.length; i += 12)
      rows.push([
        `${label}${t('（吸附点号）', ' (ads. point no.)')}`,
        groups.slice(i, i + 12).join(', '),
      ]);
  }
  return rows;
}
