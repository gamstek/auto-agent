import { defineTool } from '@coraxjs/core/tools';
import { reportInput, type ReportRequest } from '../lib/report/input';
import { runReport } from '../lib/report/service';

function startLabel(input: ReportRequest): string {
  const formats = (values: readonly ('pdf' | 'xlsx' | 'csv')[]) =>
    values.map((v) => ({ pdf: 'PDF', xlsx: 'Excel', csv: 'CSV' })[v]).join('、');
  switch (input.action) {
    case 'inspect':
      return input.source.type === 'sam' ? '读取 SAM 实测概要' : '读取 PDF 报告概要';
    case 'analyze':
      return `计算 ${[input.calculations.bet && 'BET', input.calculations.bjh && 'BJH', input.calculations.nldft && 'NLDFT'].filter(Boolean).join('、')}`;
    case 'export':
      return `生成 ${formats(input.output.formats)} 吸附报告`;
    case 'supplement':
      return `补算 PDF 缺项${input.output ? `并导出 ${formats(input.output.formats)}` : ''}`;
    case 'get_points':
      return '读取 PDF 等温线数据点';
    case 'inspect_model':
      return `查看 DFT 模型 ${input.modelId}`;
    case 'list_models':
      return '查询 DFT 模型目录';
    case 'list_ads':
      return '查询吸附质物性目录';
  }
}

export default defineTool({
  description:
    'inspect 读取 SAM/PDF 概要；analyze 按 calculations 计算；export 按 output.formats 生成文件，可在同一次调用中指定 calculations；supplement 按 targets 补算 PDF 缺项，可同时导出。PDF 来源导出补充 PDF 需要复算。材料、孔形或分支不明确时不要猜测 DFT 核。list_models、inspect_model、list_ads 查询资源，get_points 分页读取 PDF 提取点。',
  inputSchema: reportInput,
  label: { start: startLabel },
  execute: (input, { abortSignal }) => runReport(input, abortSignal),
});
