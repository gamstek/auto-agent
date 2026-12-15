import { expect, test } from 'bun:test';
import { reportEvidenceNote } from '../src/lib/report-evidence';
const source = '[1] MASTER_KB.md · BET-001 · L219：“严格单调递增”';
const part = {
  type: 'dynamic-tool',
  toolName: 'report',
  toolCallId: 'x',
  state: 'output-available',
  input: { action: 'cite' },
  output: JSON.stringify({ bibliography: `## 证据来源\n${source}` }),
} as const;
test('citation display checks actual answer, not just successful tool call', () => {
  expect(reportEvidenceNote([part], `建议 [1]\n${source}`)).toBe('');
  expect(reportEvidenceNote([part], '建议 [1]')).toContain(source);
  expect(reportEvidenceNote([part], '建议 [1]\n' + source.replace('递增', '递减'))).toContain(
    source,
  );
  expect(reportEvidenceNote([part], '建议 [2]')).toContain('没有对应');
  expect(reportEvidenceNote([], '普通文字 [1]')).toBe('');
});
