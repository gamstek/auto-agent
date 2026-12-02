import { defineWorkflowTool } from '@coraxjs/core/tools';
import { monitorInput } from '../lib/climber/monitor';
import { monitor } from '../lib/climber/monitor-workflow';

export default defineWorkflowTool({
  description:
    '只读跟踪已启动的 Climber 批次。仅在启动回执明确成功，或当前状态确认同一批次 STARTING/RUNNING 后调用。传入原 batchId、完整 experimentIds 和已知的 simulation。同一批次已有跟踪回执时，复用 taskId，不要再次调用；每次调用都会创建独立任务，跨会话不会自动合并。任务结果返回发起会话。默认每60秒查询、跟踪72小时，可设5–300秒及最多168小时。禁用或目标改变、身份不符、读失败、到期时结束跟踪。取消跟踪不会停止仪器。',
  inputSchema: monitorInput,
  label: { start: () => '后台跟踪 Climber 批次' },
  task: monitor,
});
