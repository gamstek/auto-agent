import { defineTool } from '@coraxjs/core/tools';
import { reportInput, type ReportRequest } from '../lib/report/input';
import { runReport } from '../lib/report/service';

function startLabel(input: ReportRequest): string {
  const formats = (values: readonly ('pdf' | 'xlsx')[]) =>
    values.map((v) => ({ pdf: 'PDF', xlsx: 'Excel' })[v]).join('、');
  switch (input.action) {
    case 'cite':
      return '核对推荐依据及原文位置';
    case 'evidence':
      return '读取原报告证据';
    case 'compare':
      return `试算 ${input.trials.length} 个候选方案`;
    case 'plot':
      return '绘制实测等温线（线性与半对数）';
    case 'inspect':
      return `读取 ${input.source.type.toUpperCase()} 数据概要`;
    case 'analyze':
      return `计算 ${[input.calculations.bet && 'BET', input.calculations.langmuir && 'Langmuir', input.calculations.tplot && 't-Plot', input.calculations.hk && 'HK', input.calculations.dr && 'DR', input.calculations.da && 'DA', input.calculations.bjh && 'BJH', input.calculations.nldft && 'NLDFT'].filter(Boolean).join('、')}`;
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
    '分析用户指定的原始 PDF 报告或明确指定的等温线 Excel 报告。inspect 查看报告概要；cite 核对知识库原句并编号；evidence 取证，plot 绘制实测图，compare 批算候选，analyze 复算，export 可引用选定试算，supplement 补算 PDF 缺项。list_models、inspect_model、list_ads 查资源，get_points 分页读 PDF 点表。',
  inputSchema: reportInput,
  label: { start: startLabel },
  execute: (input, { abortSignal }) => runReport(input, abortSignal),
});
