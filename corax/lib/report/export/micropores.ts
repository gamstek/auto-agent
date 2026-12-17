import type { calculateIsotherm } from '../calculate';
type Result = Extract<
  Awaited<ReturnType<typeof calculateIsotherm>>[number],
  { model: 'HK' | 'DR' | 'DA'; fitPointCount: number }
>;

export function microporeTable(r: Result, t: (zh: string, en: string) => string) {
  const fields: (string | number)[][] = [
    ['P/P0', r.pressureRange.join(' – ')],
    [t('密度转换因子', 'Density factor'), r.properties.densityConversionFactor],
  ];
  if (r.model === 'HK') {
    fields.push(
      [
        t('孔形', 'Geometry'),
        [t('狭缝', 'Slit'), t('圆柱 SF', 'Cylinder SF'), t('球形', 'Sphere')][r.poreGeometry],
      ],
      [
        t('吸附剂', 'Adsorbent'),
        ['Aluminophosphate', 'Aluminosilicate', 'Carbon (Ross/Olivier)', 'Carbon (HK)', 'Zeolite'][
          r.currentAdsorbent
        ],
      ],
      [
        t('中值孔径 (Å)', 'Median width (Å)'),
        r.medianAngstrom ??
          (r.medianUpperBoundAngstrom
            ? `≤ ${r.medianUpperBoundAngstrom.toFixed(4)}`
            : t('无法确定', 'Indeterminate')),
      ],
      [t('累计孔容 (cm³/g)', 'Volume (cm³/g)'), r.totalPoreVolumeCm3G],
      ['Cheng-Yang', r.correction ? t('启用', 'On') : t('关闭', 'Off')],
    );
    if (r.correction)
      fields.push(
        ['Langmuir P/P₀', `${r.correction.start} – ${r.correction.end}`],
        ['Qm (cm³ STP/g)', r.correction.qm],
        ['R', r.correction.correlation],
      );
    return {
      fields,
      header: [
        'P/P0',
        'Q (cm³ STP/g)',
        t('孔宽 (Å)', 'Width (Å)'),
        t('累计孔容 (cm³/g)', 'Volume (cm³/g)'),
        'dV/dw (cm³/g/Å)',
      ],
      rows: r.distribution.map((p) => [
        p.pp0,
        p.uptake,
        p.widthAngstrom,
        p.cumulativeCm3G,
        p.differential,
      ]),
    };
  }
  fields.push(
    [t('亲和系数 β', 'Affinity β'), r.beta],
    [t('指数 n', 'Exponent n'), r.exponent],
    [t('极限吸附量 (cm³ STP/g)', 'Capacity (cm³ STP/g)'), r.capacityCm3StpG],
    [t('微孔体积 (cm³/g)', 'Micropore volume (cm³/g)'), r.microporeVolumeCm3G],
    [t('微孔体积偏差 (cm³/g)', 'Volume error (cm³/g)'), r.volumeErrorCm3G],
    [t('特征能 (kJ/mol)', 'Energy (kJ/mol)'), r.energyKJMol],
    [t('当量比表面积 (m²/g)', 'Equivalent area (m²/g)'), r.equivalentAreaM2G],
    [t('斜率', 'Slope'), r.slope],
    [t('截距', 'Intercept'), r.intercept],
    ['R', r.correlation],
    ['R²', r.rSquared],
  );
  if (r.model === 'DA')
    fields.push([
      t('指数选择', 'Exponent selection'),
      r.fallback
        ? t('回退固定值', 'Fallback')
        : r.automatic
          ? t('自动', 'Automatic')
          : t('固定', 'Fixed'),
    ]);
  return {
    fields,
    header: ['P/P0', 'Q (cm³ STP/g)', '[log10(P0/P)]^n', 'log10(Q)', t('拟合值', 'Fitted')],
    rows: r.fitRows.map((p) => [p.pp0, p.uptake, p.x, p.y, p.fitted]),
  };
}
