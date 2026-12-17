import type { fitBjh } from '../solvers/bjh';
import type { sumPoreBands } from '../solvers/pore-bands';

type Translate = (zh: string, en: string) => string;
const chinese: Translate = (zh) => zh;

export function bjhTable(bins: ReturnType<typeof fitBjh>['distribution'], t = chinese) {
  const header = [
    t('孔宽范围 (Å)', 'Width range (Å)'),
    t('平均孔宽 (Å)', 'Mean width (Å)'),
    t('增量孔体积 (cm³/g)', 'Incremental volume (cm³/g)'),
    t('累积孔体积 (cm³/g)', 'Cumulative volume (cm³/g)'),
    t('增量孔面积 (m²/g)', 'Incremental area (m²/g)'),
    t('累积孔面积 (m²/g)', 'Cumulative area (m²/g)'),
  ];
  const rows = bins.map((p) => [
    `${(p.highDiameterNm * 10).toFixed(1)} - ${(p.lowDiameterNm * 10).toFixed(1)}`,
    p.diameterNm * 10,
    p.poreVolumeCm3G,
    p.cumulativeCm3G,
    p.areaM2G,
    p.cumulativeAreaM2G,
  ]);
  return { header, rows, decimals: [0, 1, 6, 6, 3, 3] };
}

export function presentedBands(result: {
  poreBands: ReturnType<typeof sumPoreBands>;
  distribution: readonly { widthAngstrom: number }[];
  kernel: { poreWidthRangeAngstrom: (number | undefined)[] };
  diagnostics?: { coverage: number[] | null; baseline: number };
  converged?: boolean;
}) {
  const { distribution, kernel, poreBands } = result;
  const first =
    Math.max(kernel.poreWidthRangeAngstrom[0] ?? 0, distribution[0]?.widthAngstrom ?? Infinity) /
    10;
  const last =
    Math.min(
      kernel.poreWidthRangeAngstrom[1] ?? Infinity,
      distribution.at(-1)?.widthAngstrom ?? 0,
    ) / 10;
  const support = result.diagnostics?.coverage;
  const lower = Math.max(first, support?.[0] ?? first),
    upper = Math.min(last, support?.[1] ?? last);
  const baseline = result.diagnostics?.baseline ?? 0;
  let cumulative = 0;
  return poreBands.map((b) => {
    const { minWidthNm: lo, maxWidthNm: hi } = b;
    const requestedInterval =
      hi === null ? `${lo === 50 ? '>' : '≥'} ${lo}` : lo === 0 ? `< ${hi}` : `${lo} – ${hi}`;
    const start = Math.max(lower, lo),
      end = Math.min(upper, hi ?? Infinity);
    const covered = result.converged !== false && support !== null && start < end;
    const partial = covered && (start > lo || end !== (hi ?? Infinity));
    const interval = partial
      ? `${Number(start.toFixed(5))} – ${Number(end.toFixed(5))}`
      : requestedInterval;
    const volume = covered ? Math.max(0, Math.min(b.volumeCm3G, b.cumulativeCm3G - baseline)) : 0;
    cumulative += volume;
    return {
      ...b,
      requestedInterval,
      status:
        result.converged === false
          ? 'unconverged'
          : !covered
            ? 'uncovered'
            : partial
              ? 'partial'
              : 'full',
      coveredMinWidthNm: covered ? start : null,
      coveredMaxWidthNm: covered ? end : null,
      interval,
      covered,
      volumeCm3G: covered ? volume : null,
      fraction:
        covered && b.fraction !== null
          ? b.volumeCm3G
            ? (b.fraction * volume) / b.volumeCm3G
            : 0
          : null,
      cumulativeCm3G: covered ? cumulative : null,
    };
  });
}
