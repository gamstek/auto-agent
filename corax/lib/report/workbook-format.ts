import { z } from 'zod';

export const reportFormatId = 'auto-agent/isotherm-v2';
export const displaySheet = '等温线表格报告';
export const firstDisplayRow = 7;
export const workbookProvenance = z.strictObject({
  origin: z.enum(['PDF', 'SAM', 'XLSX']),
  originalSha256: z.string().regex(/^[a-f0-9]{64}$/i),
  unverifiedUnitPages: z.array(z.number().int().positive()),
  rejectedRows: z.number().int().nonnegative(),
});
export type WorkbookProvenance = z.infer<typeof workbookProvenance>;
