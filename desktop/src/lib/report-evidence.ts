import type { CoraxMessagePart } from '@auto-agent/desktop-protocol';

// Check only complete tool receipts in this answer. Do not rewrite Corax history.
export function reportEvidenceNote(parts: readonly CoraxMessagePart[], answer: string) {
  const sources = new Map<string, Set<string>>();
  for (const part of parts) {
    if (
      part.type !== 'dynamic-tool' ||
      part.state !== 'output-available' ||
      part.partial ||
      (part.toolMetadata?.corax?.name ?? part.toolName) !== 'report'
    )
      continue;
    let value = part.output;
    if (typeof value === 'string') {
      if (!value.includes('bibliography') && !value.includes('"citations"')) continue;
      try {
        value = JSON.parse(value);
      } catch {
        continue;
      }
    }
    if (!value || typeof value !== 'object') continue;
    const out = value as { bibliography?: unknown; citations?: { references?: unknown } };
    const lines = typeof out.bibliography === 'string' ? out.bibliography.split('\n') : [];
    if (Array.isArray(out.citations?.references))
      out.citations.references.forEach((r, i) => {
        if (
          r &&
          typeof r.quote === 'string' &&
          typeof r.file === 'string' &&
          Number.isInteger(r.line)
        )
          lines.push(`[${i + 1}] ${r.file} · ${r.section} · L${r.line}：“${r.quote}”`);
      });
    for (const line of lines) {
      const id = /^\[(\d+)\] /.exec(line)?.[1];
      if (!id) continue;
      if (!sources.has(id)) sources.set(id, new Set());
      sources.get(id)!.add(line);
    }
  }
  if (!sources.size) return '';
  const ids = new Set([...answer.matchAll(/\[(\d+)\](?!\()/g)].map((m) => m[1]!));
  const notes: string[] = [];
  for (const id of ids.size ? ids : sources.keys()) {
    const entries = sources.get(id);
    if (!entries) {
      notes.push(`[${id}] 本条回复没有对应的核验记录。`);
      continue;
    }
    if (entries.size > 1) {
      notes.push(`[${id}] 多次核验的编号冲突，请核对对应关系。`, ...entries);
      continue;
    }
    for (const line of entries) if (!answer.includes(line)) notes.push(line);
  }
  return notes.length
    ? `引文核对：答复中的来源与工具记录不完全一致，以下为核对依据。\n${notes.join('\n')}`
    : '';
}
