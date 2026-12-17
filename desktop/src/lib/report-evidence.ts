import type { ChatCallState, CoraxMessagePart } from '@auto-agent/desktop-protocol';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkMath from 'remark-math';
import remarkGfm from 'remark-gfm';

const parser = unified().use(remarkParse).use(remarkMath).use(remarkGfm);
export const citationMarker = /(?<![\w\\])(\[\d+\])(?!\()/g;
function citationText(text: string) {
  const ids = new Set<string>();
  type Node = { type: string; value?: string; children?: Node[] };
  function walk(n: Node) {
    if (n.type === 'text' && n.value)
      for (const m of n.value.matchAll(citationMarker)) ids.add(m[1]!.slice(1, -1));
    if (!['link', 'linkReference', 'image', 'definition'].includes(n.type))
      n.children?.forEach(walk);
  }
  walk(parser.parse(text));
  return ids;
}

// A retry may change the excerpt selectors, but must verify the same sources.
function citationLocations(input: unknown) {
  if (
    !input ||
    typeof input !== 'object' ||
    !('action' in input) ||
    input.action !== 'cite' ||
    !('recommendations' in input) ||
    !Array.isArray(input.recommendations)
  )
    return;
  const keys: string[] = [];
  for (const item of input.recommendations) {
    if (!Array.isArray(item?.sources)) return;
    for (const s of item.sources) {
      if (typeof s?.file !== 'string' || !Number.isInteger(s.line)) return;
      keys.push(JSON.stringify([s.file, s.page, s.line]));
    }
  }
  return keys.length ? JSON.stringify(keys.sort()) : undefined;
}

export function recoveredCitationCalls(
  parts: readonly CoraxMessagePart[],
  calls: Readonly<Record<string, ChatCallState>>,
) {
  const resolved = new Set<string>(),
    hidden = new Set<string>();
  for (let i = parts.length - 1; i >= 0; i--) {
    const part = parts[i]!;
    if (
      part.type !== 'dynamic-tool' ||
      (part.toolMetadata?.corax?.name ?? part.toolName) !== 'report'
    )
      continue;
    const key = citationLocations(part.input);
    if (!key) continue;
    const call = calls[part.toolCallId];
    if (call?.status === 'completed' && part.state === 'output-available' && !part.partial)
      resolved.add(key);
    else if (
      call?.status === 'failed' &&
      resolved.has(key) &&
      /请用 keyword 定位短句|无法唯一定位关键词|正文不符，请选取有内容的正文行/.test(
        call.errorText ?? '',
      )
    )
      hidden.add(part.toolCallId);
  }
  return hidden;
}

// Earlier cite receipts wrapped a single row in quotes, without its header.
// Only change the display; never infer a historical column's meaning.
export function displayCitationRows(text: string) {
  if (!text.includes('|')) return text;
  return text.replace(
    /^(\[\d+\] [^\r\n]*?\.md · [^\r\n]*?· L\d+：)“(\|[^\r\n]+\|)”\s*$/gm,
    (original: string, label: string, row: string) => {
      const count = (row.match(/(?<!\\)\|/g)?.length ?? 0) - 1;
      if (count < 2 || count > 32) return original;
      const columns = Array.from({ length: count }, (_, i) => `第 ${i + 1} 列`);
      return `${label}（原记录未保存表头）\n\n| ${columns.join(' | ')} |\n|${' --- |'.repeat(count)}\n${row}\n\n`;
    },
  );
}

// Check only complete tool receipts in this answer. Do not rewrite Corax history.
export function reportEvidence(parts: readonly CoraxMessagePart[], answer: string) {
  const sources = new Map<string, Map<string, string>>();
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
    const explanations = new Map<string, string>();
    const lines =
      typeof out.bibliography === 'string'
        ? out.bibliography.split(/\r?\n(?=\[\d+\] )/).map((s) => s.trim())
        : [];
    if (Array.isArray(out.citations?.references))
      out.citations.references.forEach((r, i) => {
        if (
          r &&
          typeof r.quote === 'string' &&
          typeof r.file === 'string' &&
          Number.isInteger(r.line)
        ) {
          const entry = `[${i + 1}] ${r.file} · ${r.section} · L${r.line}：${typeof r.table === 'string' ? `\n\n${r.table}` : `“${r.quote}”`}`;
          lines.push(entry);
          if (typeof r.explanation === 'string') explanations.set(entry, `解读：${r.explanation}`);
          else if (typeof r.context === 'string' && !r.table)
            explanations.set(entry, `适用条件：${r.context}`);
        }
      });
    for (const line of lines) {
      const id = /^\[(\d+)\] /.exec(line)?.[1];
      if (!id) continue;
      if (!sources.has(id)) sources.set(id, new Map());
      const set = sources.get(id)!;
      set.set(line, explanations.get(line) ?? set.get(line) ?? '');
    }
  }
  if (!sources.size) return;
  // Remove only the generated bibliography, preserving any following paragraphs.
  const lines = answer.split('\n');
  const blocks = parser.parse(answer).children;
  const header =
    (blocks
      .filter(
        (n) =>
          (n.type === 'heading' || n.type === 'paragraph') &&
          n.position &&
          /^\s*(?:#{1,6}\s*)?(?:\*\*)?(?:证据来源|依据来源|参考依据|引用来源)(?:[（(].*?[）)])?[：:]?(?:\*\*)?\s*$/.test(
            lines[n.position.start.line - 1]!,
          ),
      )
      .at(-1)?.position?.start.line ?? 0) - 1;
  if (header >= 0) {
    const used = citationText(lines.slice(0, header).join('\n'));
    const removed = new Set<number>();
    let end = header + 1;
    let reference: string | undefined;
    while (end < lines.length) {
      const row = lines[end]!.trim();
      if (/^#{1,6}\s|^```|^~~~/.test(row)) break;
      const id = /^(?:[-*]\s*)?\[(\d+)\](?!\()/.exec(row)?.[1];
      if (id) {
        const followsReference = reference !== undefined && removed.has(end - 1);
        reference = undefined;
        if (
          sources.has(id) &&
          (/\.(?:md|pdf)\b|·\s*L\d+|来源|引文|原句|引用|^\[\d+\]\s*\*\*/i.test(row) ||
            (followsReference && used.has(id) && /^\[\d+\]\s*[^\s。；：！？]{1,12}$/.test(row)))
        ) {
          reference = id;
          removed.add(end);
        }
      } else if (row.startsWith('|')) {
        const entries = reference && sources.get(reference);
        if (!entries) break;
        const table = [...entries.keys()]
          .map((entry) => entry.split('\n\n').slice(1).join('\n\n'))
          .find(
            (text) => text && lines.slice(end, end + text.split('\n').length).join('\n') === text,
          );
        if (!table) break;
        for (let i = 0; i < table.split('\n').length; i++) removed.add(end + i);
        end += table.split('\n').length - 1;
      } else if (row) {
        reference = undefined;
        if (!lines[end - 1]?.trim()) break;
      }
      end++;
    }
    if (removed.size) {
      removed.add(header);
      for (const i of removed) lines[i] = '';
    }
  }
  const body = lines.join('\n').trim();
  const ids = citationText(body);
  const items = [];
  for (const id of [...(ids.size ? ids : sources.keys())].sort((a, b) => Number(a) - Number(b))) {
    const entries = sources.get(id);
    const [source, description] = entries?.size === 1 ? [...entries][0]! : ['', ''];
    const note =
      source || `[${id}] ${entries ? '编号对应多个来源，无法唯一确认。' : '没有对应的核验记录。'}`;
    items.push({ id, description, note });
  }
  const bibliography = items
    .map(({ description, note }) => [description, note].filter(Boolean).join('\n\n'))
    .join('\n\n');
  return { body, items, copy: `${body}\n\n## 证据来源\n\n${bibliography}` };
}
