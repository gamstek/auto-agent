// SiCOPE can print units beside each column or below staggered column labels.
export function pressureUnits(lines: string[]) {
  const head = lines.join(' ').normalize('NFKC');
  const unit = '(mmHg|kPa|MPa|Pa|bar|mbar|Torr)';
  const labeled = (label: string) =>
    new RegExp(`${label}\\s*\\(\\s*${unit}\\s*\\)`).exec(head)?.[1];
  const absolute = labeled('绝对(?:压力)?') ?? labeled('\\(p\\s*/\\s*p[°0]\\)');
  const saturation = labeled('饱和压力') ?? labeled('\\(h:min\\)');
  const factors: Record<string, number> = {
    mmhg: 1,
    torr: 1,
    kpa: 760 / 101.325,
    pa: 760 / 101325,
    mpa: 760 / 0.101325,
    bar: 760 / 1.01325,
    mbar: 760 / 1013.25,
  };
  return {
    absolute,
    saturation,
    pScale: absolute && factors[absolute.toLowerCase()],
    p0Scale: saturation && factors[saturation.toLowerCase()],
  };
}
