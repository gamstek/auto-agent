import { expect, test } from 'bun:test';
import { recoveredCitationCalls, reportEvidence } from '../src/lib/report-evidence';
const source = '[1] MASTER_KB.md · BET-001 · L219：“严格单调递增”';
const part = {
  type: 'dynamic-tool',
  toolName: 'report',
  toolCallId: 'x',
  state: 'output-available',
  input: { action: 'cite' },
  output: JSON.stringify({ bibliography: `## 证据来源\n${source}` }),
} as const;
test('only recovered lookup failures for the same citation locations are folded', () => {
  const input = {
    action: 'cite',
    recommendations: [{ sources: [{ file: 'MASTER_KB.md', line: 358 }] }],
  };
  const retry = { ...part, input };
  const failed = {
    ...part,
    output: undefined,
    state: 'output-error' as const,
    errorText: '无法唯一定位关键词',
    input,
    toolCallId: 'failed',
  };
  const calls = {
    failed: { status: 'failed' as const, errorText: failed.errorText },
    x: { status: 'completed' as const },
  };
  expect([...recoveredCitationCalls([failed, retry], calls)]).toEqual(['failed']);
  expect(recoveredCitationCalls([retry, failed], calls).size).toBe(0);
  expect(
    recoveredCitationCalls(
      [
        failed,
        {
          ...retry,
          input: {
            ...input,
            recommendations: [{ sources: [{ file: 'MASTER_KB.md', line: 354 }] }],
          },
        },
      ],
      calls,
    ).size,
  ).toBe(0);
  expect(
    recoveredCitationCalls([failed, retry], {
      ...calls,
      failed: { status: 'failed', errorText: '读取文件失败' },
    }).size,
  ).toBe(0);
});
test('citation display checks actual answer, not just successful tool call', () => {
  const result = reportEvidence(
    [part],
    `建议 [1]\n## 证据来源\n${source.replace('递增', '递减')}\n\n保留后续说明。`,
  )!;
  expect(result.copy).toContain(source);
  expect(result.copy).not.toContain('递减');
  expect(result.copy.split('证据来源')).toHaveLength(2);
  expect(result.body).toContain('保留后续说明。');
  expect(reportEvidence([part], '建议 [2]')?.copy).toContain('没有对应');
  expect(reportEvidence([], '普通文字 [1]')).toBeUndefined();
});
test('structured receipt keeps the interpretation separate and does not copy unverified wording', () => {
  const output = JSON.stringify({
    citations: {
      references: [
        {
          file: 'MASTER_KB.md',
          line: 219,
          section: 'BET-001',
          quote: '严格单调递增',
          explanation: '检查右端是否下降。',
        },
      ],
    },
  });
  const result = reportEvidence([{ ...part, output }], '选区 [1]\n\n**证据来源**\n[1] 改写的引文')!;
  expect(result.items).toEqual([
    { id: '1', description: '解读：检查右端是否下降。', note: source },
  ]);
  expect(result.copy).not.toContain('改写的引文');
  expect(result.copy).toContain(source);
  expect(result.copy).not.toContain('引文核对');
});
test('repeated references preserve subsequent data and conflicting receipts stay ambiguous', () => {
  const table = '| 结果 |\n| --- |\n| 42 |';
  const answer = `建议 [1][1]\n## 证据来源\n${source}\n\n${table}`;
  const result = reportEvidence([part, part], answer)!;
  expect(result.items).toHaveLength(1);
  expect(result.copy).toContain(table);
  expect(result.copy.split(source)).toHaveLength(2);
  const other = { ...part, toolCallId: 'y', output: part.output.replace('219', '220') };
  expect(reportEvidence([part, other], answer)?.copy).toContain('无法唯一确认');
});
test('non-citation text survives multi-line bibliographies and code does not become evidence', () => {
  const answer =
    '结论 [1]，数组 x[3]，`[4]`，以及 [5](https://example.org)\n\n## 证据来源\n[1] 来源 A\n保留独立解释\n[1] 错误来源 B\n[2] 重要限制说明\n\n```\n[6] 代码\n```';
  const result = reportEvidence([part], answer)!;
  expect(result.body).toContain('保留独立解释');
  expect(result.body).toContain('重要限制说明');
  expect(result.copy).not.toContain('错误来源 B');
  expect(result.items.map((i) => i.id)).toEqual(['1', '2']);
});
