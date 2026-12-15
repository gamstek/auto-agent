export type Branch = 'adsorption' | 'desorption';
export type Point = {
  pp0: number;
  uptake: number;
  pressureMmHg?: number;
  targetPP0?: number;
  reportUse?: Partial<Record<'bet' | 'langmuir' | 'tplot', number>>;
};
export type UptakeUnit = 'cm3(STP)/g' | 'mmol/g';

export type Isotherm = {
  gas?: string;
  temperatureK?: number;
  branches: Record<Branch, Point[]>;
  uptakeUnit: UptakeUnit;
};

export const stpVolumePerMmol = 22.414;
export const fitUptakeUnit = 'cm3(STP)/g' as const;

export function fittedPressureRange(points: readonly { pp0: number }[]): [number, number] {
  const pressures = points.map((p) => p.pp0);
  return [Math.min(...pressures), Math.max(...pressures)];
}
