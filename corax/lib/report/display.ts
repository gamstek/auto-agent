// Display precision only: raw export and calculations retain the source values.
export const decimals = { pp0: 9, pressure: 6, uptake: 4 };

// Human-readable labels for report output only. Keep the calculation and
// round-trip workbook keys unchanged.
const labels: Record<string, [string, string]> = {
  adsorption: ['吸附支', 'Adsorption'],
  desorption: ['脱附支', 'Desorption'],
  unknown: ['未确认', 'Unconfirmed'],
  'harkins-jura': ['Harkins and Jura', 'Harkins and Jura'],
  halsey: ['Halsey', 'Halsey'],
  'type-1': ['Kruk–Jaroniec–Sayari (KJS)', 'Kruk–Jaroniec–Sayari (KJS)'],
  'broekhoff-de-boer': ['Broekhoff–de Boer', 'Broekhoff–de Boer'],
  'carbon-black-stsa': ['Carbon Black STSA', 'Carbon Black STSA'],
  standard: ['标准修正', 'Standard'],
  kjs: ['KJS 修正', 'KJS'],
  target: ['目标压力点', 'Target pressure'],
  nearest: ['最接近目标压力的实测点', 'Nearest measured point'],
  rouquerol: ['Rouquerol 极大值点', 'Rouquerol maximum'],
  query: ['按压力和孔宽筛选', 'Pressure and width limits'],
  adjacent: ['保留孔宽边界邻点', 'Include boundary neighbours'],
  all: ['全范围', 'Full range'],
  ascending: ['从小孔到大孔', 'Small to large'],
  descending: ['从大孔到小孔', 'Large to small'],
  ads: ['吸附质物性', 'Adsorptive properties'],
  override: ['指定值', 'Specified value'],
  'g12-nitrogen-default': ['氮气默认值', 'Nitrogen default'],
  gas: ['按吸附质', 'Gas minimum'],
  kernel: ['按模型核', 'Kernel minimum'],
  fixed: ['固定值', 'Fixed'],
  'l-curve': ['L 曲线', 'L-curve'],
  'grid-fallback': ['网格回退值', 'Grid fallback'],
  'sustained-pressure-reversal': ['压力持续反向', 'Sustained pressure reversal'],
  'report-counts': ['原报告分支点数', 'Reported branch counts'],
  'user-confirmed': ['用户确认', 'User confirmed'],
  'no-desorption-detected': ['未识别到脱附支', 'No desorption detected'],
  'labeled-desorption': ['原表标注脱附支', 'Desorption label'],
  'Excel mapping': ['工作表分支标记', 'Worksheet mapping'],
  bet: ['BET', 'BET'],
  bjh_adsorption: ['BJH 吸附支', 'BJH adsorption'],
  bjh_desorption: ['BJH 脱附支', 'BJH desorption'],
  nldft: ['NLDFT', 'NLDFT'],
  calculate: ['补算，见计算结果', 'See calculation results'],
  reported: ['原报告已提供', 'reported'],
  blocked: ['前置条件未满足', 'blocked'],
  needs_model: ['待确认模型核', 'model required'],
  ok: ['已计算', 'Calculated'],
  warning: ['见诊断说明', 'See notes'],
  invalid: ['无效', 'Invalid'],
};
export function reportLabel(value: string, language: 'zh-CN' | 'en' = 'zh-CN') {
  return Object.hasOwn(labels, value) ? labels[value][language === 'en' ? 1 : 0] : value;
}
export function displayNumber(value: unknown, digits: number) {
  return typeof value === 'number' && Number.isFinite(value) ? value.toFixed(digits) : '—';
}
function clock(value: unknown) {
  if (typeof value !== 'string') return;
  const m = /^(\d{4})[/-](\d{2})[/-](\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(value.trim());
  if (!m) return;
  const [year, month, day, h, min, s] = m.slice(1).map(Number);
  const ms = Date.UTC(year, month - 1, day, h, min, s),
    d = new Date(ms);
  if (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day &&
    h < 24 &&
    min < 60 &&
    s < 60
  )
    return ms;
}
export function elapsedClock(start: unknown, end: unknown) {
  const a = clock(start),
    b = clock(end);
  if (a === undefined || b === undefined || b < a) return undefined;
  const minutes = Math.floor((b - a) / 60_000);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
