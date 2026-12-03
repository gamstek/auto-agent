import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { readLocalFile } from './local-file';

export async function readPdfPages(
  path: string,
  signal?: AbortSignal,
  range?: { startPage: number; pageCount: number },
) {
  const data = await readLocalFile(path, '.pdf', 32 * 1024 * 1024);
  const sha256 = createHash('sha256').update(data).digest('hex');
  const entry = createRequire(import.meta.url).resolve('pdfjs-dist/legacy/build/pdf.mjs');
  const { getDocument }: typeof import('pdfjs-dist/legacy/build/pdf.mjs') = await import(
    pathToFileURL(entry).href
  );
  signal?.throwIfAborted();
  const task = getDocument({ data, useSystemFonts: false, stopAtErrors: true });
  const cancel = () => {
    void task.destroy().catch(() => {});
  };
  signal?.addEventListener('abort', cancel, { once: true });
  try {
    const doc = await task.promise,
      start = range?.startPage ?? 1,
      end = Math.min(doc.numPages, start + (range?.pageCount ?? doc.numPages) - 1);
    if (!range && doc.numPages > 150) throw new Error('PDF 超过 150 页，请指定页码范围分段读取。');
    if (start > doc.numPages) throw new Error(`页码超出范围，共 ${doc.numPages} 页。`);
    const pages = [];
    for (let n = start; n <= end; n++) {
      signal?.throwIfAborted();
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      if (content.items.length > 20000) throw new Error('单页文字项过多。');
      const rows: { y: number; cells: { x: number; text: string }[] }[] = [];
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const [, , , , x, y] = item.transform;
        let row = rows.find((r) => Math.abs(r.y - y) < 2);
        if (!row) rows.push((row = { y, cells: [] }));
        row.cells.push({ x, text: item.str.trim() });
      }
      pages.push({
        page: n,
        lines: rows
          .sort((a, b) => b.y - a.y)
          .map((row) =>
            row.cells
              .sort((a, b) => a.x - b.x)
              .map((c) => c.text)
              .join(' '),
          ),
      });
      page.cleanup();
    }
    return { pages, totalPages: doc.numPages, sha256 };
  } finally {
    signal?.removeEventListener('abort', cancel);
    await task.destroy();
  }
}
