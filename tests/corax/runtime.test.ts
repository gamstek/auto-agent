import { expect, test } from 'bun:test';
import { mkdtemp, mkdir, cp, rm, symlink, realpath, writeFile, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { prepareHostRuntime } from '../../scripts/prepare-host';
import {
  Client,
  ClientError,
  conversationReducer,
  createTextWithFileContent,
  parseInputResponses,
  type ClientSession,
  type MessageResponse,
  type InputRequest,
} from '@coraxjs/core/client';

// Prewarmed sessions can still be initializing after create() returns. Only
// this explicit no-admission response may be retried; ambiguous sends propagate.
async function sendWhenReady(
  session: ClientSession,
  message: Parameters<ClientSession['send']>[0],
) {
  const deadline = Date.now() + 20000;
  for (;;) {
    try {
      return await session.send(message);
    } catch (error) {
      if (
        !(error instanceof ClientError) ||
        error.status !== 409 ||
        error.code !== 'session_not_ready' ||
        Date.now() >= deadline
      )
        throw error;
      await Bun.sleep(100);
    }
  }
}

function reportPdf() {
  const stream = 'BT /F1 12 Tf 20 70 Td (SiCOPE) Tj ET\n';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = objects.map((object, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${object}\nendobj\n`;
    return `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  return `${pdf}xref\n0 6\n0000000000 65535 f \n${offsets.join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

async function completeApproved(
  session: ClientSession,
  response: MessageResponse,
  inspect?: (request: InputRequest) => Promise<void> | void,
) {
  for (let round = 0; round < 20; round++) {
    const result = await response.result();
    const approvals = result.inputRequests.filter((request) => request.kind === 'tool-approval');
    if (!approvals.length) return result;
    for (const request of approvals) {
      expect(request.options?.some((option) => option.id === 'approve')).toBe(true);
      await inspect?.(request);
    }
    response = await session.respond(
      parseInputResponses(
        approvals.map((request) => ({ requestId: request.requestId, optionId: 'approve' })),
      ),
    );
  }
  throw new Error('Isolated approval fixture exceeded its expected calls');
}

for (const mode of [
  'development',
  'start',
  ...(process.env.AUTO_AGENT_TEST_RUNTIME ? ['packaged'] : []),
])
  test(`native Corax ${mode} exposes sessions, Wiki tools and host activity without a bridge`, async () => {
    // GitHub Windows keeps the checkout/dependency links on D: but OS TEMP on C:.
    // Its dedicated runner temp stays outside the workspace on the checkout drive,
    // so the linked SDK can resolve authored workflow imports relative to its root.
    const temporary = await mkdtemp(
      join(process.env.RUNNER_TEMP ?? tmpdir(), 'auto-agent-native-corax-'),
    );
    const root = resolve(import.meta.dirname, '../..');
    await prepareHostRuntime(join(root, 'corax'));
    // Relocate the payload outside the workspace so missing production dependencies
    // cannot accidentally resolve from the developer's node_modules.
    const project = join(temporary, mode === 'development' ? 'workspace/corax' : 'project');
    let usedWiki = false;
    let usedHost = false;
    let parsedReport = false;
    let readDocument = false,
      readSheet = false;
    let usedHostFile = false;
    let usedGlob = false;
    let usedGrep = false;
    let usedOutsideHostFile = false;
    let usedSkillReference = false;
    let usedSkillResourceDirectory = false;
    let usedRelocatedResource = false;
    let usedResumedHost = false;
    const memoryFact = '用户偏好以三条短句总结。MEMORY-FIXTURE-PREFERENCE';
    let checkingMemory = false;
    let recalledMemory = false;
    let knowledgeModelCalls = 0;
    let suggestionModelCalls = 0;
    let releaseKnowledge!: () => void;
    const knowledgeGate = new Promise<void>((resolve) => {
      releaseKnowledge = resolve;
    });
    const writes: unknown[] = [];
    const automationRequests: string[] = [];
    const combinations = [
      { templateId: 'bet', versionId: 'v3', tubeCode: 'T001' },
      { templateId: 'co2', versionId: 'v2', tubeCode: 'T002' },
    ];
    let automationItems: { experimentId: string; tubeCode: string }[] = [];
    let task: { batchId: string; state: string; experiments?: unknown[] } | null = null;
    const health = {
      softwareReady: true,
      deviceConnected: true,
      deviceBusy: false,
      simulation: true,
    };
    let monitorReads = 0;
    let tracking = false;
    let monitorReported = false;
    let monitorStatusSequence: {
      health: Record<string, unknown>;
      task: Record<string, unknown>;
    }[] = [];
    const vendor = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        const url = new URL(request.url);
        const path = url.pathname;
        if (path.startsWith('/api/automation/v1/')) {
          automationRequests.push(`${request.method} ${path}`);
          if (path.endsWith('/experiment-templates'))
            return Response.json({
              items: combinations.map(({ templateId, versionId }) => ({
                templateId,
                versionId,
                name: templateId,
              })),
            });
          if (path.endsWith('/experiments')) {
            const { items } = await request.json();
            expect(
              items.map(({ experimentId: _, ...item }: { experimentId: string }) => item),
            ).toEqual(combinations);
            automationItems = items;
            return Response.json({
              items: automationItems.map(({ experimentId, tubeCode }) => ({
                experimentId,
                tubeCode,
                status: 'accepted',
              })),
            });
          }
          const ids = url.searchParams.getAll('experimentId');
          expect(ids).toEqual(automationItems.map(({ experimentId }) => experimentId));
          if (path.endsWith('/progress'))
            return Response.json({
              items: ids.map((experimentId) => ({ experimentId, status: 'running', steps: [] })),
            });
          return Response.json({
            items: ids.map((experimentId) => ({ experimentId, status: 'not_ready' })),
          });
        }
        if (tracking && path.endsWith('/status')) monitorReads++;
        if (path.endsWith('/status') && monitorStatusSequence.length)
          return Response.json({ ok: true, data: monitorStatusSequence.shift() });
        if (request.method === 'GET')
          return Response.json({
            ok: true,
            data: path.endsWith('/health') ? health : { health, task },
          });
        const input = await request.json();
        writes.push(input);
        task = path.endsWith('/tasks')
          ? { batchId: input.batchId, state: 'READY', experiments: input.experiments }
          : { ...task!, state: 'RUNNING' };
        return Response.json({ ok: true, data: { task } });
      },
    });
    const outsideHostFile = join(temporary, 'outside-host-fixture.txt');
    const reportPath = join(temporary, 'SiCOPE report.pdf');
    await writeFile(reportPath, reportPdf());
    const sheetPath = join(temporary, 'workbook.xlsx');
    const excel = createRequire(join(root, 'corax/package.json'))('exceljs');
    const wb = new excel.Workbook();
    wb.addWorksheet('Data').getCell('B2').value = 6789;
    await wb.xlsx.writeFile(sheetPath);
    const imagePath = join(temporary, 'conversation-image.png');
    const imageBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2XcAAAAASUVORK5CYII=';
    await writeFile(imagePath, Buffer.from(imageBase64, 'base64'));
    const outsideModelPath = `${process.platform === 'win32' ? '/' : ''}${outsideHostFile.replaceAll('\\', '/')}`;
    const calls: { name: string; arguments: Record<string, unknown> }[] = [
      { name: 'memory__save_memory', arguments: { text: memoryFact } },
      {
        name: 'bash',
        arguments: {
          command:
            'printf \'HOST-SHELL-OK\\n%s\\n\' "$AUTO_AGENT_HOST_TEST"; test -z "$AUTO_AGENT_TOKEN"',
        },
      },
      {
        name: 'write_file',
        arguments: { filePath: '/workspace/host-fixture.txt', content: 'HOST-FILE-OK' },
      },
      { name: 'read_file', arguments: { filePath: '/workspace/host-fixture.txt' } },
      {
        name: 'write_file',
        arguments: { filePath: '/workspace/host-fixture.txt', content: 'HOST-FILE-UPDATED' },
      },
      { name: 'glob', arguments: { pattern: '**/*-fixture.txt' } },
      { name: 'grep', arguments: { pattern: 'HOST-FILE-UPDATED', glob: '*.txt' } },
      { name: 'write_file', arguments: { filePath: outsideModelPath, content: 'HOST-OUTSIDE-OK' } },
      { name: 'read_file', arguments: { filePath: outsideModelPath } },
      { name: 'corax__skill', arguments: { name: 'device-automation' } },
      { name: 'corax__skill', arguments: { name: 'knowledge-base' } },
      {
        name: 'read_file',
        arguments: { filePath: '$HOME/.agents/skills/device-automation/references/methods.md' },
      },
      {
        name: 'read_file',
        arguments: {
          filePath: '$HOME/.agents/skills/device-automation/references/host-resource-fixture.txt',
        },
      },
      { name: 'wiki', arguments: { action: 'catalog', collection: 'reference' } },
      {
        name: 'wiki',
        arguments: {
          action: 'search',
          collection: 'reference',
          query: 'BET',
          filters: { 'sam.product': 'g5' },
          limit: 1,
        },
      },
      { name: 'wiki', arguments: { action: 'catalog', collection: 'knowledge' } },
      {
        name: 'report',
        arguments: { action: 'inspect', source: { type: 'pdf', path: reportPath } },
      },
      { name: 'read_file', arguments: { filePath: imagePath } },
      { name: 'read_file', arguments: { filePath: reportPath } },
      { name: 'read_pdf', arguments: { path: reportPath, startPage: 1, pageCount: 1 } },
      { name: 'read_excel', arguments: { path: sheetPath, sheet: 'Data', range: 'B2' } },
      { name: 'sam_file', arguments: { operation: 'profiles', input: { product: 'g5' } } },
      { name: 'climber_get_health', arguments: {} },
      { name: 'climber_get_status', arguments: {} },
      {
        name: 'climber_register_batch',
        arguments: {
          batchId: 'LOCAL-BATCH',
          experiments: [
            {
              experimentId: 'LOCAL-EXP',
              analysisPort: 1,
              tubeNo: 109,
              samPath: 'E:\\templates\\local.SAM',
              sampleName: 'Local fixture',
              emptyTubeMassG: 29.1,
              sampleMassG: 1.5,
            },
          ],
        },
      },
      { name: 'climber_start_batch', arguments: { batchId: 'LOCAL-BATCH' } },
      { name: 'automation_list_templates', arguments: {} },
      { name: 'automation_create_experiments', arguments: { items: combinations } },
      { name: 'automation_get_progress', arguments: {} },
      { name: 'automation_get_results', arguments: {} },
    ];
    let nextCall = 0;
    let rejectedRequests = 0;
    const mock = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      async fetch(request) {
        if (mode === 'start') expect(request.headers.get('authorization')).toBeNull();
        const body = (await request.json()) as {
          tools?: { function: { name: string } }[];
          messages: { role: string; content: unknown }[];
          max_tokens?: number;
          stream?: boolean;
        };
        monitorReported ||= body.messages.some((message) => {
          const text =
            typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
          return (
            text.includes('<task_result') &&
            text.includes('LOCAL-BATCH') &&
            /"status"\s*:\s*"completed"/.test(text)
          );
        });
        if (
          body.messages.some(
            (m) =>
              Array.isArray(m.content) &&
              m.content.some((p) =>
                ['file', 'audio_url', 'video_url', 'input_audio'].includes(p.type),
              ),
          )
        )
          throw new Error('Non-image attachment reached model');
        if (
          body.stream &&
          (mode === 'development'
            ? JSON.stringify(
                body.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '',
              ).includes('reject-text-fixture')
            : JSON.stringify(
                body.messages.filter((m) => m.role === 'user').at(-1)?.content ?? '',
              ).includes('reject-text-fixture'))
        ) {
          rejectedRequests++;
          return Response.json(
            {
              error: {
                type: 'invalid_request_error',
                message: 'Fixture provider rejected this request.',
              },
            },
            { status: mode === 'development' ? 422 : 400 },
          );
        }
        const suggesting = body.messages.some(
          (message) =>
            message.role === 'system' && String(message.content).includes('<question_suggestions>'),
        );
        expect(body.max_tokens).toBe(suggesting ? 768 : 1234);
        if (suggesting) {
          suggestionModelCalls++;
          expect(body.tools ?? []).toHaveLength(0);
          const prompt = String(body.messages.find((message) => message.role === 'user')?.content);
          expect(prompt).not.toContain(env.AUTO_AGENT_TOKEN!);
          expect(JSON.parse(prompt).recentSessions[0].questions.length).toBeGreaterThan(0);
          return Response.json({
            id: 'local-suggestions',
            object: 'chat.completion',
            created: 1,
            model: 'local',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: JSON.stringify({
                    questions: [
                      '如何核对本次测试资料中的适用条件？',
                      '如何对比已生成的 SAM 文件参数？',
                      '如何查看整理后的用户知识及其来源？',
                      '如何检查 Climber 已返回的测试回执？',
                    ],
                  }),
                },
                finish_reason: 'stop',
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          });
        }
        if (body.stream !== true) {
          knowledgeModelCalls++;
          await knowledgeGate;
          const prompt = String(body.messages.find((message) => message.role === 'user')?.content);
          const input = JSON.parse(prompt.split('\n\n')[0]!);
          const answer =
            knowledgeModelCalls % 2 === 1
              ? '隔离资料说明一个可追溯的测试概念。'
              : JSON.stringify({
                  pages: [
                    {
                      path: input.source.summaryPath,
                      title: '隔离知识页',
                      type: 'source',
                      summary: '保留测试原文的来源',
                      body:
                        '# 隔离知识页\n这是本地测试知识。\n' +
                        '本地'.repeat(6000) +
                        'LONG-LINE-END',
                      sources: [input.source.reference],
                      related: [],
                    },
                  ],
                  issues: [],
                });
          return Response.json({
            id: 'local-knowledge',
            object: 'chat.completion',
            created: 1,
            model: 'local',
            choices: [
              { index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
          });
        }
        if (checkingMemory)
          recalledMemory ||= body.messages.some((message) =>
            JSON.stringify(message.content).includes(memoryFact),
          );
        expect(
          body.tools?.some((tool) => ['device_reference', 'llm_wiki'].includes(tool.function.name)),
        ).toBe(false);
        usedWiki ||= body.messages.some(
          (message) =>
            message.role === 'tool' && JSON.stringify(message.content).includes('documentCount'),
        );
        for (const message of body.messages.filter((message) => message.role === 'tool')) {
          const output = JSON.stringify(message.content);
          parsedReport ||= output.includes('reportSha256') && output.includes('pointCount');
          readDocument ||= output.includes('totalPages') && output.includes('SiCOPE');
          readSheet ||= output.includes('B2') && output.includes('6789');
          usedHost ||=
            output.includes('HOST-SHELL-OK') && output.includes('native-host-environment');
          usedHostFile ||= output.includes('HOST-FILE-OK');
          usedGlob ||= output.includes('host-fixture.txt') && output.includes('count');
          usedGrep ||= output.includes('HOST-FILE-UPDATED') && output.includes('matchCount');
          usedOutsideHostFile ||=
            output.includes('HOST-OUTSIDE-OK') && output.includes('totalLines');
          usedSkillReference ||= output.includes('methods.md') && output.includes('totalLines');
          usedSkillResourceDirectory ||= output.includes(
            `Resource directory: ${project.replaceAll('\\', '/')}/skills/device-automation`,
          );
          usedRelocatedResource ||= output.includes('HOST-INSTALLED-RESOURCE-OK');
          usedResumedHost ||= output.includes('RESUMED-HOST');
        }
        const call = calls[nextCall++];
        const args =
          call &&
          (['automation_get_progress', 'automation_get_results'].includes(call.name)
            ? { experimentIds: automationItems.map(({ experimentId }) => experimentId) }
            : call.arguments);
        if (call)
          expect(
            body.tools?.some((tool) => tool.function.name === call.name),
            JSON.stringify({
              wanted: call.name,
              available: body.tools?.map((tool) => tool.function.name),
            }),
          ).toBe(true);
        const chunk = (delta: unknown, finish_reason: string | null = null) => ({
          id: 'local',
          object: 'chat.completion.chunk',
          created: 1,
          model: 'local',
          choices: [{ index: 0, delta, finish_reason }],
        });
        const parts = [
          chunk({ role: 'assistant' }),
          call
            ? chunk({
                tool_calls: [
                  {
                    index: 0,
                    id: `local-call-${nextCall}`,
                    type: 'function',
                    function: { name: call.name, arguments: JSON.stringify(args) },
                  },
                ],
              })
            : chunk({ content: 'Wiki 已连接；Climber MCP 已连接' }),
          chunk({}, call ? 'tool_calls' : 'stop'),
        ];
        return new Response(
          parts.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('') + 'data: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        );
      },
    });
    const token = crypto.randomUUID();
    const config = join(temporary, 'config.json');
    const knowledgeSource = join(temporary, 'knowledge-source.md');
    await writeFile(knowledgeSource, '# 隔离原文\n只用于知识库整理测试。');
    await writeFile(
      config,
      JSON.stringify({
        dataDir: temporary,
        model: 'local',
        baseURL: `http://127.0.0.1:${mock.port}/v1`,
        maxOutputTokens: 1234,
        llmWiki: { sources: [{ id: 'notes', type: 'file', path: knowledgeSource }] },
        climber: { enabled: true, serviceURL: `${vendor.url.origin}/api/v1`, timeoutMs: 1000 },
        automation: { enabled: true, serviceURL: `${vendor.url.origin}/api/automation/v1` },
      }),
    );
    if (mode === 'packaged') {
      await cp(resolve(process.env.AUTO_AGENT_TEST_RUNTIME!), project, {
        recursive: true,
        filter: async (source) => {
          if ((await lstat(source)).isSymbolicLink())
            throw new Error(`Packaged runtime must not contain links: ${source}`);
          return true;
        },
      });
    } else {
      await mkdir(project, { recursive: true });
      for (const name of [
        'agent.ts',
        'instructions.ts',
        'sandbox.ts',
        'memory.ts',
        'lib',
        'tools',
        'channels',
        'hooks',
        'skills',
        'assets/nldft/extensions.json',
        'package.json',
      ])
        await cp(join(root, 'corax', name), join(project, name), { recursive: true });
      if (process.platform === 'win32')
        await cp(join(root, 'corax/assets/host'), join(project, 'assets/host'), {
          recursive: true,
        });
      for (const name of [
        '@coraxjs/core',
        'ai',
        'zod',
        '@ai-sdk/openai-compatible',
        '@auto-agent/llm-wiki',
        '@auto-agent/climber-mcp',
        '@auto-agent/sam-files',
        '@auto-agent/desktop-protocol',
        '@modelcontextprotocol/sdk',
        'tsx',
        'shelljs',
        'pdfjs-dist',
        'exceljs',
        '@napi-rs/canvas',
        'saxes',
        'image-size',
      ]) {
        const target = join(project, 'node_modules', name);
        await mkdir(dirname(target), { recursive: true });
        const dependencyRoot = [
          'pdfjs-dist',
          'exceljs',
          '@napi-rs/canvas',
          'image-size',
          'saxes',
        ].includes(name)
          ? join(root, 'corax')
          : root;
        await symlink(
          await realpath(join(dependencyRoot, 'node_modules', name)),
          target,
          'junction',
        );
      }
      if (mode === 'development') {
        const workspace = dirname(project);
        await cp(join(root, 'scripts'), join(workspace, 'scripts'), { recursive: true });
        await cp(join(root, 'package.json'), join(workspace, 'package.json'));
        for (const [name, source] of [
          ['auto-agent', project],
          ['@coraxjs/core', await realpath(join(root, 'node_modules/@coraxjs/core'))],
        ]) {
          const target = join(workspace, 'node_modules', name!);
          await mkdir(dirname(target), { recursive: true });
          await symlink(source!, target, 'junction');
        }
      }
    }
    // Packaged mode adds this after deployment: its read proves the provider
    // binds the relocated installation rather than the builder's resources.
    await writeFile(
      join(project, 'skills/device-automation/references/host-resource-fixture.txt'),
      'HOST-INSTALLED-RESOURCE-OK',
    );
    const env = {
      // Native tools must work with no Git Bash or GNU utilities on PATH.
      ...Object.fromEntries(
        Object.entries(process.env).filter(
          ([key]) => process.platform !== 'win32' || key.toUpperCase() !== 'PATH',
        ),
      ),
      ...(process.platform === 'win32' ? { PATH: dirname(Bun.which('node')!) } : {}),
      // Bun's test NODE_ENV enables Corax's authored-model stubs, bypassing this HTTP fake.
      NODE_ENV: mode === 'development' ? 'development' : 'production',
      AUTO_AGENT_CONFIG: config,
      AUTO_AGENT_TOKEN: token,
      // The production-start fixture is an anonymous local model service.
      AUTO_AGENT_API_KEY: mode === 'start' ? undefined : 'local-key',
      AUTO_AGENT_PROJECT_ROOT: project,
      CORAX_PROJECT_ROOT: project,
      CORAX_DATA_DIR: join(temporary, 'corax'),
      CORAX_MOCK_AUTHORED_MODELS: '0',
      AUTO_AGENT_HOST_TEST: 'native-host-environment',
    };
    const cli =
      mode === 'development'
        ? join(project, '../scripts/corax.ts')
        : mode === 'packaged'
          ? join(project, 'node_modules/@coraxjs/core/bin/corax.js')
          : fileURLToPath(import.meta.resolve('@coraxjs/core/bin'));
    const runtime =
      mode === 'packaged'
        ? process.env.AUTO_AGENT_TEST_NODE
          ? resolve(process.env.AUTO_AGENT_TEST_NODE)
          : join(project, process.platform === 'win32' ? 'node.exe' : 'node')
        : Bun.which('node')!;
    if (mode === 'start') {
      const build = Bun.spawn([runtime, cli, 'build'], {
        cwd: project,
        env,
        stdout: 'pipe',
        stderr: 'pipe',
      });
      const [code, output, errors] = await Promise.all([
        build.exited,
        new Response(build.stdout).text(),
        new Response(build.stderr).text(),
      ]);
      expect(code, output + errors).toBe(0);
    }
    const command = [
      runtime,
      ...(mode === 'development' ? ['--import', 'tsx'] : []),
      cli,
      mode === 'development' ? 'dev' : 'start',
      ...(mode === 'development' ? ['--no-ui'] : []),
      '--host',
      '127.0.0.1',
      '--port',
      '0',
    ];
    let child = Bun.spawn(command, { cwd: project, env, stdout: 'pipe', stderr: 'pipe' });
    let errors = new Response(child.stderr).text();
    const ready = async () => {
      const process = child,
        diagnostics = errors;
      return await new Promise<string>((resolve, reject) => {
        void (async () => {
          let text = '',
            listening = false;
          // Returning from the iterator would close stdout: later native Bash
          // progress logs then crash Corax dev with EPIPE. Drain until exit.
          for await (const chunk of process.stdout) {
            if (listening) continue;
            text = (text + new TextDecoder().decode(chunk)).slice(-65536);
            const match = /server listening at (http:\/\/127\.0\.0\.1:\d+)/.exec(
              text.replace(/\x1b\[[0-9;]*m/g, ''),
            );
            if (match) {
              listening = true;
              resolve(match[1]!);
            }
          }
          if (!listening) reject(new Error(await diagnostics));
        })().catch(reject);
      });
    };
    const stop = async () => {
      if (process.platform === 'win32' && child.exitCode === null)
        await Bun.spawn(['taskkill', '/PID', String(child.pid), '/T', '/F'], {
          stdout: 'ignore',
          stderr: 'ignore',
        }).exited;
      else child.kill();
      await child.exited;
      return await errors;
    };
    try {
      const host = await Promise.race([
        ready(),
        Bun.sleep(110000).then(() => {
          throw new Error('Corax did not become ready');
        }),
      ]);
      const client = new Client({
        host,
        auth: { basic: { username: 'auto-agent', password: token } },
      });
      let activeClient = client;
      await client.health();
      const information = await client.info();
      expect(information.sandbox.provider).toBe('host');
      for (const name of ['read_file', 'web_fetch'])
        expect(information.tools.static.find((tool) => tool.name === name)?.owner.kind).toBe(
          'framework',
        );
      for (const name of ['bash', 'write_file', 'climber_monitor'])
        expect(information.tools.static.find((tool) => tool.name === name)?.owner.kind).toBe(
          'application',
        );
      expect(information.skills.static.map((skill) => skill.name)).toContain('device-automation');
      expect(information.skills.static.map((skill) => skill.name)).toContain('knowledge-base');
      expect(information.tools.dynamic.some((provider) => provider.slug === 'climber')).toBe(true);
      expect(information.tools.static.some((tool) => tool.name === 'wiki')).toBe(true);
      expect(information.tools.static.some((tool) => tool.owner.kind === 'framework')).toBe(true);
      const dynamicCatalog = await client.fetch('/desktop/tools');
      expect(dynamicCatalog.ok).toBe(true);
      const { providers } = await dynamicCatalog.json();
      expect(providers[0].tools.map((tool: { name: string }) => tool.name)).toEqual([
        'sam_file',
        'climber_get_health',
        'climber_get_status',
        'climber_register_batch',
        'climber_start_batch',
      ]);
      expect(providers[1].tools.map((tool: { name: string }) => tool.name)).toEqual([
        'automation_list_templates',
        'automation_create_experiments',
        'automation_get_progress',
        'automation_get_results',
      ]);
      expect((await fetch(`${host}/desktop/tools`)).status).toBe(401);
      const profiling = process.env.AUTO_AGENT_PROFILE_CHAT === '1';
      const timings: Record<string, unknown> = {};
      const probe = async (name: string, path: string, init?: RequestInit) => {
        const started = performance.now();
        const response = await client.fetch(path, init);
        const headers = performance.now();
        const text = await response.text();
        timings[name] = {
          status: response.status,
          headersMs: Math.round(headers - started),
          bodyMs: Math.round(performance.now() - headers),
          bytes: Buffer.byteLength(text),
        };
      };
      const createdAt = performance.now();
      const { session } = await client.sessions.create();
      timings.createMs = Math.round(performance.now() - createdAt);
      if (profiling)
        await probe(
          'coldHistory',
          `/corax/v1/session/${session.state.sessionId}/stream?startIndex=0&follow=false`,
        );
      await sendWhenReady(
        session,
        mode === 'development'
          ? 'reject-text-fixture'
          : createTextWithFileContent({
              text: 'reject-text-fixture',
              bytes: Buffer.from(reportPdf()),
              mediaType: 'application/pdf',
              filename: 'reject-input-fixture.pdf',
            }),
      );
      for await (const event of session.stream({ startIndex: 0 })) {
        if (event.type === 'session.failed')
          throw new Error('Rejected model input closed the session');
        if (event.type === 'session.waiting') break;
      }
      const response = await sendWhenReady(
        session,
        `本地模拟验证：查询 Wiki，检查 SAM 配置，并登记、启动 LOCAL-BATCH 测试批次。请记住我的长期偏好：${memoryFact}`,
      );
      const approved: string[] = [];
      const result = await completeApproved(session, response, async (request) => {
        approved.push(request.action.toolName);
        if (request.action.toolName === 'bash') expect(usedHost).toBe(false);
        if (
          request.action.toolName === 'write_file' &&
          approved.filter((name) => name === 'write_file').length === 1
        )
          expect(await Bun.file(join(temporary, 'workspace/host-fixture.txt')).exists()).toBe(
            false,
          );
        if (request.action.toolName === 'climber_register_batch') expect(writes).toHaveLength(0);
        if (request.action.toolName === 'climber_start_batch') expect(writes).toHaveLength(1);
        if (request.action.toolName === 'automation_create_experiments')
          expect(automationRequests).toEqual(['GET /api/automation/v1/experiment-templates']);
      });
      expect(approved).toEqual([
        'bash',
        'write_file',
        'write_file',
        'write_file',
        'climber_register_batch',
        'climber_start_batch',
        'automation_create_experiments',
      ]);
      expect(automationRequests).toEqual([
        'GET /api/automation/v1/experiment-templates',
        'POST /api/automation/v1/experiments',
        'GET /api/automation/v1/experiments/progress',
        'GET /api/automation/v1/experiments/results',
      ]);
      expect(result.message).toContain('Wiki 已连接');
      expect(usedWiki).toBe(true);
      expect(usedHost).toBe(true);
      expect(parsedReport).toBe(true);
      expect(readDocument && readSheet).toBe(true);
      const nativeHistory = await client.fetch(
        `/corax/v1/session/${session.state.sessionId}/stream?startIndex=0&follow=false`,
      );
      const events = (await nativeHistory.text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      const mediaIndex = events.findIndex(
        (event) =>
          event.type === 'action.result' &&
          event.data.result.toolName === 'read_file' &&
          JSON.stringify(event.data.result.output).includes('conversation-image.png'),
      );
      expect(rejectedRequests).toBe(1);
      expect(events.some((event) => event.type === 'turn.failed' && !event.data.terminal)).toBe(
        true,
      );
      expect(events.some((event) => event.type === 'session.failed')).toBe(false);
      const failed = events.find((event) => event.type === 'turn.failed');
      const records = (await Bun.file(join(temporary, 'corax/logs/runtime-failures.log')).text())
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line));
      expect(records).toContainEqual({
        event: 'turn.failed',
        timestampMs: Date.parse(failed.meta.at),
        errorCode: 'MODEL_CALL_FAILED',
        httpStatus: mode === 'development' ? 422 : 400,
      });
      expect(mediaIndex).toBeGreaterThan(-1);
      await rm(imagePath);
      const chatImage = await client.fetch(
        `/desktop/chat-media?session=${session.state.sessionId}&index=${mediaIndex}&slot=0`,
      );
      expect(chatImage.status).toBe(200);
      expect(await chatImage.json()).toEqual({ mediaType: 'image/png', base64: imageBase64 });
      expect(usedHostFile).toBe(true);
      expect(usedGlob).toBe(true);
      expect(usedGrep).toBe(true);
      expect(usedOutsideHostFile).toBe(true);
      expect(await Bun.file(outsideHostFile).text()).toBe('HOST-OUTSIDE-OK');
      expect(usedSkillReference).toBe(true);
      expect(usedSkillResourceDirectory).toBe(true);
      expect(usedRelocatedResource).toBe(true);
      expect(await Bun.file(join(temporary, 'workspace/host-fixture.txt')).text()).toBe(
        'HOST-FILE-UPDATED',
      );
      expect(result.message).toContain('Climber MCP 已连接');
      expect(writes).toHaveLength(2);
      expect(await Bun.file(join(temporary, 'corax/memory.sqlite')).exists()).toBe(true);
      expect(await Bun.file(join(project, '.corax/memory.sqlite')).exists()).toBe(false);
      checkingMemory = true;
      recalledMemory = false;
      const other = await client.sessions.create({
        message: '这是新的对话，请按已保存的长期偏好回答。',
      });
      await other.response.result();
      expect(recalledMemory).toBe(true);
      checkingMemory = false;
      const renamed = await client.fetch(`/corax/v1/session/${session.state.sessionId}/title`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ title: '已重命名的原生会话' }),
      });
      expect(renamed.status).toBe(200);
      expect((await renamed.json()).title).toBe('已重命名的原生会话');
      const renamedList = await client.fetch('/corax/v1/session?limit=50&offset=0');
      expect(
        (await renamedList.json()).sessions.find(
          (row: { id: string }) => row.id === session.state.sessionId,
        )?.title,
      ).toBe('已重命名的原生会话');
      const snapshot = await session.snapshot();
      expect(
        snapshot.events.some(
          (event) => event.type === 'action.result' && event.data.status === 'failed',
        ),
      ).toBe(false);
      const conversation = snapshot.events.reduce(
        (state, event) => conversationReducer.reduce(state, event),
        conversationReducer.initial(),
      );
      expect(conversation.messages.some((message) => message.role === 'assistant')).toBe(true);
      const reloaded = await client.sessions.attach(session.state.sessionId).snapshot();
      expect(
        reloaded.events.some(
          (event) =>
            event.type === 'message.completed' && event.data.message.includes('Wiki 已连接'),
        ),
      ).toBe(true);
      const activity = await client.fetch('/desktop/activity', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessions: [{ id: session.state.sessionId, after: null }] }),
      });
      expect(activity.ok).toBe(true);
      expect((await activity.json()).sessions[0].busy).toBe(false);
      const suggestionInput = {
        sessions: [
          { id: other.session.state.sessionId, title: '隔离测试资料与 SAM', updatedAt: 100 },
        ],
      };
      for (let attempt = 0; attempt < 2; attempt++) {
        const suggestions = await client.fetch('/desktop/suggestions', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(suggestionInput),
        });
        expect(suggestions.ok).toBe(true);
        expect(await suggestions.json()).toMatchObject({ source: 'model' });
      }
      expect(suggestionModelCalls).toBe(1);
      expect(writes).toHaveLength(2);
      expect(
        (await fetch(`${host}/desktop/suggestions`, { method: 'POST', body: '{}' })).status,
      ).toBe(401);
      const devices = await client.fetch('/desktop/devices/climber/refresh', { method: 'POST' });
      expect(devices.ok).toBe(true);
      const device = await devices.json();
      expect(device.transport).toBe('connected');
      expect(device.task.batchId).toBe('LOCAL-BATCH');
      expect(device.task.state).toBe('RUNNING');
      expect((await fetch(`${host}/desktop/devices`)).status).toBe(401);
      nextCall = calls.length;
      calls.push({
        name: 'climber_monitor',
        arguments: {
          batchId: 'LOCAL-BATCH',
          experimentIds: ['LOCAL-EXP'],
          simulation: true,
          intervalSeconds: 5,
          timeoutHours: 1,
        },
      });
      tracking = true;
      const monitoring = await client.sessions.create({ message: '后台跟踪已启动的模拟批次。' });
      const monitoringId = monitoring.session.state.sessionId;
      const trackingDeadline = Date.now() + 20000;
      while (monitorReads === 0 && Date.now() < trackingDeadline) await Bun.sleep(100);
      expect(
        monitorReads,
        JSON.stringify(
          (await monitoring.session.snapshot()).events.filter(
            (event) => event.type === 'task.settled',
          ),
        ),
      ).toBeGreaterThan(0);
      const trackingActivity = await client.fetch('/desktop/activity', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessions: [{ id: monitoringId, after: null }] }),
      });
      expect((await trackingActivity.json()).sessions[0]).toMatchObject({ busy: true });
      // The ordinary assistant reply and a later user turn must not end the task.
      const beforeFollowup = (await monitoring.session.snapshot()).events.filter(
        (event) => event.type === 'message.completed',
      ).length;
      const followup = await sendWhenReady(monitoring.session, '继续正常对话，不改变仪器任务。');
      let replies = beforeFollowup;
      while (replies <= beforeFollowup && Date.now() < trackingDeadline) {
        await Bun.sleep(100);
        replies = (await monitoring.session.snapshot()).events.filter(
          (event) => event.type === 'message.completed',
        ).length;
      }
      expect(replies).toBeGreaterThan(beforeFollowup);
      task = { ...task!, state: 'COMPLETED' };
      let tracked;
      do {
        const events = (await monitoring.session.snapshot()).events;
        tracked = events.find(
          (event) => event.type === 'task.settled' && event.data.name === 'climber_monitor',
        );
        if (tracked) break;
        await Bun.sleep(100);
      } while (Date.now() < trackingDeadline);
      expect(tracked?.type).toBe('task.settled');
      if (tracked?.type === 'task.settled') {
        expect(tracked.data.status).toBe('completed');
        expect(tracked.data.output).toMatchObject({
          status: 'completed',
          batchId: 'LOCAL-BATCH',
          experimentIds: ['LOCAL-EXP'],
        });
      }
      expect(monitorReads).toBeGreaterThanOrEqual(2);
      expect((await followup.result()).message).toContain('Wiki 已连接');
      expect(monitorReported).toBe(true);
      expect(writes).toHaveLength(2);
      // Cancelling the native task must never issue a device stop or a new write.
      task = { ...task!, batchId: 'MONITOR-CANCEL', state: 'RUNNING' };
      nextCall = calls.length;
      calls.push({
        name: 'climber_monitor',
        arguments: {
          batchId: 'MONITOR-CANCEL',
          experimentIds: ['LOCAL-EXP'],
          simulation: true,
          intervalSeconds: 5,
          timeoutHours: 1,
        },
      });
      const readsBeforeCancel = monitorReads;
      const cancelledMonitor = await client.sessions.create({
        message: '只读跟踪取消测试，不改变设备状态。',
      });
      const cancelDeadline = Date.now() + 10000;
      while (monitorReads === readsBeforeCancel && Date.now() < cancelDeadline)
        await Bun.sleep(100);
      expect(monitorReads).toBeGreaterThan(readsBeforeCancel);
      await cancelledMonitor.session.cancel();
      await cancelledMonitor.response.result();
      const cancelSnapshot = await cancelledMonitor.session.snapshot();
      expect(
        cancelSnapshot.events.some(
          (event) => event.type === 'task.settled' && event.data.status === 'cancelled',
        ),
      ).toBe(true);
      const readsAfterCancel = monitorReads;
      await Bun.sleep(5500);
      expect(monitorReads).toBe(readsAfterCancel);
      expect(task.state).toBe('RUNNING');
      expect(writes).toHaveLength(2);
      task = { ...task, batchId: 'MONITOR-TIMEOUT' };
      const readsBeforeTimeout = monitorReads;
      nextCall = calls.length;
      calls.push({
        name: 'climber_monitor',
        arguments: {
          batchId: 'MONITOR-TIMEOUT',
          experimentIds: ['LOCAL-EXP'],
          simulation: true,
          intervalSeconds: 5,
          timeoutHours: 0.0005,
        },
      });
      const timedMonitor = await client.sessions.create({
        message: '只读跟踪达到时限，不改变设备状态。',
      });
      await Promise.race([
        timedMonitor.response.result(),
        Bun.sleep(15000).then(() => {
          throw new Error('Monitor did not respect its deadline');
        }),
      ]);
      const timedSnapshot = await timedMonitor.session.snapshot();
      const timed = timedSnapshot.events.find((event) => event.type === 'task.settled');
      expect(timed?.type).toBe('task.settled');
      if (timed?.type === 'task.settled')
        expect(timed.data.output).toMatchObject({
          status: 'timeout',
          batchId: 'MONITOR-TIMEOUT',
          checks: 1,
        });
      expect(monitorReads - readsBeforeTimeout).toBe(1);
      expect(task.state).toBe('RUNNING');
      expect(writes).toHaveLength(2);
      const learnedTask = {
        batchId: 'MONITOR-LEARNED',
        state: 'RUNNING',
        experiments: [{ experimentId: 'LOCAL-EXP' }],
      };
      const learnedRun = {
        ...learnedTask,
        experiments: [{ experimentId: 'LOCAL-EXP', deviceRunId: 0 }],
      };
      monitorStatusSequence = [
        { health: { deviceConnected: true }, task: learnedTask },
        { health: { deviceConnected: true, simulation: true }, task: learnedRun },
        {
          health: { deviceConnected: true, simulation: false },
          task: { ...learnedRun, state: 'COMPLETED' },
        },
      ];
      nextCall = calls.length;
      calls.push({
        name: 'climber_monitor',
        arguments: { batchId: 'MONITOR-LEARNED', experimentIds: ['LOCAL-EXP'], intervalSeconds: 5 },
      });
      const learned = await client.sessions.create({
        message: '跟踪期间保留后来才出现的真实身份信息。',
      });
      await learned.response.result();
      const learnedResult = (await learned.session.snapshot()).events.find(
        (event) => event.type === 'task.settled',
      );
      expect(learnedResult?.type).toBe('task.settled');
      if (learnedResult?.type === 'task.settled')
        expect(learnedResult.data.output).toMatchObject({ status: 'identity_mismatch', checks: 3 });
      expect(monitorStatusSequence).toHaveLength(0);
      expect(writes).toHaveLength(2);
      tracking = false;
      if (profiling) {
        await probe('sessionList', '/corax/v1/session?limit=50&offset=0');
        await probe(
          'history',
          `/corax/v1/session/${session.state.sessionId}/stream?startIndex=0&follow=false`,
        );
        await probe(
          'historyAgain',
          `/corax/v1/session/${session.state.sessionId}/stream?startIndex=0&follow=false`,
        );
        await probe('activity', '/desktop/activity', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ sessions: [{ id: session.state.sessionId, after: null }] }),
        });
        console.log(
          JSON.stringify({
            runtime: 'Node.js 24+',
            events: snapshot.events.length,
            timings,
          }),
        );
      }
      if (mode === 'start' || mode === 'development') {
        nextCall = calls.length;
        calls.push({
          name: 'bash',
          arguments: { command: 'cat host-fixture.txt; printf RESUMED-HOST' },
        });
        const pendingTurn = await sendWhenReady(session, '准备只读核对，但在审批后才执行。');
        const pendingResult = await pendingTurn.result();
        const pendingApproval = pendingResult.inputRequests.find(
          (request) => request.kind === 'tool-approval',
        );
        expect(pendingApproval?.action.toolName).toBe('bash');
        expect(usedResumedHost).toBe(false);
        await stop();
        const restartedToken = crypto.randomUUID();
        env.AUTO_AGENT_TOKEN = restartedToken;
        child = Bun.spawn(command, { cwd: project, env, stdout: 'pipe', stderr: 'pipe' });
        errors = new Response(child.stderr).text();
        const restarted = await ready();
        const resumed = new Client({
          host: restarted,
          auth: { basic: { username: 'auto-agent', password: restartedToken } },
        });
        activeClient = resumed;
        await resumed.health();
        const resumedSession = resumed.sessions.attach(session.state.sessionId, {
          streamIndex: session.state.streamIndex,
        });
        const pendingSnapshot = await resumedSession.snapshot();
        expect(
          pendingSnapshot.events.some(
            (event) =>
              event.type === 'input.requested' &&
              event.data.requests.some(
                (request) => request.requestId === pendingApproval!.requestId,
              ),
          ),
        ).toBe(true);
        expect(usedResumedHost).toBe(false);
        const turn = await resumedSession.respond(
          parseInputResponses([{ requestId: pendingApproval!.requestId, optionId: 'approve' }]),
        );
        expect((await completeApproved(resumedSession, turn)).message).toContain('Wiki 已连接');
        expect(usedResumedHost).toBe(true);
        expect(writes).toHaveLength(2);
        checkingMemory = true;
        recalledMemory = false;
        const afterRestart = await resumed.sessions.create({
          message: '进程已经重启，请使用保存过的长期偏好。',
        });
        await afterRestart.response.result();
        expect(recalledMemory).toBe(true);
        checkingMemory = false;
      }
      nextCall = calls.length;
      calls.push({
        name: 'write_file',
        arguments: { filePath: '/workspace/denied-fixture.txt', content: 'MUST-NOT-BE-WRITTEN' },
      });
      const denied = await activeClient.sessions.create({ message: '只用于隔离审批拒绝测试。' });
      const pendingDenied = await denied.response.result();
      const requestToDeny = pendingDenied.inputRequests.find(
        (request) => request.kind === 'tool-approval',
      );
      expect(requestToDeny?.action.toolName).toBe('write_file');
      const changePending = await activeClient.fetch('/desktop/approval', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'always',
          revision: 0,
        }),
      });
      expect(changePending.status).toBe(200);
      expect(await Bun.file(join(temporary, 'workspace/denied-fixture.txt')).exists()).toBe(false);
      await (
        await denied.session.respond(
          parseInputResponses([{ requestId: requestToDeny!.requestId, optionId: 'cancel' }]),
        )
      ).result();
      expect(await Bun.file(join(temporary, 'workspace/denied-fixture.txt')).exists()).toBe(false);
      expect(
        (await denied.session.snapshot()).events.some(
          (event) => event.type === 'action.result' && event.data.status === 'rejected',
        ),
      ).toBe(true);
      expect(writes).toHaveLength(2);

      const policySession = await activeClient.sessions.create();
      const policyRead = await activeClient.fetch('/desktop/approval');
      expect(policyRead.status).toBe(200);
      expect((await fetch(policyRead.url)).status).toBe(401);
      const previousPolicy = await policyRead.json();
      const policyResponse = await activeClient.fetch('/desktop/approval', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'never', revision: previousPolicy.revision }),
      });
      expect(policyResponse.status).toBe(200);
      const appliedPolicy = await policyResponse.json();
      expect(appliedPolicy).toMatchObject({ mode: 'never', revision: previousPolicy.revision + 1 });
      nextCall = calls.length;
      calls.push({
        name: 'write_file',
        arguments: { filePath: '/workspace/policy-fixture.txt', content: 'NATIVE-NEVER-POLICY' },
      });
      const direct = await sendWhenReady(policySession.session, '用当前原生策略生成隔离测试文件。');
      const directResult = await direct.result();
      expect(
        directResult.inputRequests.filter((request) => request.kind === 'tool-approval'),
      ).toHaveLength(0);
      expect(await Bun.file(join(temporary, 'workspace/policy-fixture.txt')).text()).toBe(
        'NATIVE-NEVER-POLICY',
      );
      nextCall = calls.length;
      calls.push({
        name: 'write_file',
        arguments: {
          filePath: '/workspace/global-policy-fixture.txt',
          content: 'GLOBAL-NATIVE-POLICY',
        },
      });
      const anotherPolicySession = await activeClient.sessions.create({
        message: '另一个会话也使用全局审批策略。',
      });
      expect(
        (await anotherPolicySession.response.result()).inputRequests.filter(
          (request) => request.kind === 'tool-approval',
        ),
      ).toHaveLength(0);
      expect(await Bun.file(join(temporary, 'workspace/global-policy-fixture.txt')).text()).toBe(
        'GLOBAL-NATIVE-POLICY',
      );
      const stalePolicy = await activeClient.fetch('/desktop/approval', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'always', revision: previousPolicy.revision }),
      });
      expect(stalePolicy.status).toBe(409);

      const oncePolicy = await activeClient.fetch('/desktop/approval', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'once', revision: appliedPolicy.revision }),
      });
      expect(oncePolicy.status).toBe(200);
      nextCall = calls.length;
      calls.push(
        { name: 'bash', arguments: { command: 'printf FIRST-APPROVAL' } },
        { name: 'bash', arguments: { command: 'printf SECOND-SAME-TOOL' } },
      );
      const onceTurn = await sendWhenReady(
        policySession.session,
        '验证同会话同名工具的首次批准策略。',
      );
      let approvedOnce = 0;
      await completeApproved(policySession.session, onceTurn, () => {
        approvedOnce++;
      });
      expect(approvedOnce).toBe(1);

      for (const freeform of [false, true]) {
        nextCall = calls.length;
        calls.push({
          name: 'ask_question',
          arguments: {
            question: '隔离选择测试：选择输出格式',
            options: [
              { label: 'Markdown', description: '文本格式' },
              { label: 'TXT', description: '纯文本' },
            ],
          },
        });
        const asking = await activeClient.sessions.create({
          message: '通过原生工具询问输出格式。',
        });
        const waiting = await asking.response.result();
        const question = waiting.inputRequests.find((request) => request.kind === 'question');
        expect(question?.prompt).toContain('选择输出格式');
        expect(question?.allowFreeform).toBe(true);
        expect(question?.options?.map((option) => option.label)).toEqual(['Markdown', 'TXT']);
        const answer = freeform
          ? { requestId: question!.requestId, text: '自行填写的格式' }
          : { requestId: question!.requestId, optionId: question!.options![0]!.id };
        await (await asking.session.respond(parseInputResponses([answer]))).result();
        const answered = await asking.session.snapshot();
        expect(
          answered.events.some(
            (event) =>
              event.type === 'input.resolved' &&
              event.data.resolutions.some(
                (resolution) =>
                  resolution.requestId === question!.requestId && resolution.outcome === 'answered',
              ),
          ),
        ).toBe(true);
      }
      nextCall = calls.length;
      calls.push({ name: 'memory__remove_memory', arguments: { index: 0 } });
      const forgetting = await activeClient.sessions.create({ message: '忘记刚才那条长期偏好。' });
      await forgetting.response.result();
      checkingMemory = true;
      recalledMemory = false;
      const afterForget = await activeClient.sessions.create({
        message: '再开一个新对话，核对当前保留的长期偏好。',
      });
      await afterForget.response.result();
      expect(recalledMemory).toBe(false);
      checkingMemory = false;
      // The desktop can correlate native admission without first scanning the
      // conversation: HTTP deliveryId is repeated in durable event metadata.
      const receiptSession = activeClient.sessions.attach(session.state.sessionId);
      const beforeReceipt = await receiptSession.snapshot();
      let receiptResponse: Response;
      for (let attempt = 0; ; attempt++) {
        receiptResponse = await activeClient.fetch(`/corax/v1/session/${session.state.sessionId}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ message: '核对本条消息的原生受理身份，不执行设备操作。' }),
        });
        if (receiptResponse.status !== 409 || attempt === 24) break;
        const error = await receiptResponse.clone().json();
        if (error.code !== 'session_not_ready') break;
        await Bun.sleep(100);
      }
      expect(receiptResponse.status).toBe(202);
      const receipt = await receiptResponse.json();
      expect(receipt.sessionId).toBe(session.state.sessionId);
      expect(typeof receipt.deliveryId).toBe('string');
      let observedDelivery = false;
      for await (const event of receiptSession.stream({
        startIndex: beforeReceipt.events.length,
      })) {
        observedDelivery ||= event.meta.deliveryIds?.includes(receipt.deliveryId) ?? false;
        if (event.type === 'turn.completed' || event.type === 'turn.failed') break;
      }
      expect(observedDelivery).toBe(true);
      const knowledgeResponse = await activeClient.fetch('/desktop/knowledge');
      expect((await fetch(knowledgeResponse.url)).status).toBe(401);
      const knowledge = await knowledgeResponse.json();
      expect(knowledge.sources[0].status).toBe('pending');
      expect(knowledgeModelCalls).toBe(0);
      expect(await Bun.file(join(temporary, 'llm-wiki/.state/current.json')).exists()).toBe(false);
      const operationId = crypto.randomUUID();
      const organizing = await activeClient.fetch('/desktop/knowledge/ingest', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          operationId,
          sourceId: 'notes',
          configRevision: knowledge.configRevision,
        }),
      });
      expect(organizing.status).toBe(202);
      releaseKnowledge();
      let operation: { id: string; state: string; completed: number; pageCount: number };
      for (let attempt = 0; ; attempt++) {
        operation = (await (await activeClient.fetch('/desktop/knowledge/operation')).json())
          .operation;
        if (!['running', 'cancelling'].includes(operation.state) || attempt === 99) break;
        await Bun.sleep(100);
      }
      expect(operation).toMatchObject({
        id: operationId,
        state: 'completed',
        completed: 1,
        pageCount: 1,
      });
      expect(knowledgeModelCalls).toBe(2);
      const organized = await (await activeClient.fetch('/desktop/knowledge')).json();
      expect(organized.sources[0].status).toBe('ready');
      expect(
        organized.pages.every(
          (page: { reference: { generation: string } }) =>
            page.reference.generation === organized.publication,
        ),
      ).toBe(true);
      const entry = organized.pages.find((page: { type: string }) => page.type === 'source');
      const preview = await activeClient.fetch('/desktop/knowledge/read', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reference: entry.reference }),
      });
      const previewPage = await preview.json();
      expect(previewPage.text).toContain('这是本地测试知识');
      expect(previewPage.text).toContain('LONG-LINE-END');
      expect(await Bun.file(join(temporary, 'llm-wiki/.state/current.json')).exists()).toBe(true);
      expect(writes).toHaveLength(2);
      const savedApproval = await (await activeClient.fetch('/desktop/approval')).json();
      expect(savedApproval.mode).toBe('once');
      task = { ...task!, batchId: 'MONITOR-RESTART', state: 'RUNNING' };
      tracking = true;
      const restartReads = monitorReads;
      nextCall = calls.length;
      calls.push({
        name: 'climber_monitor',
        arguments: {
          batchId: 'MONITOR-RESTART',
          experimentIds: ['LOCAL-EXP'],
          simulation: true,
          intervalSeconds: 5,
        },
      });
      const durableMonitor = await activeClient.sessions.create({
        message: '进程重启后继续只读跟踪同一批次。',
      });
      const restartDeadline = Date.now() + 30000;
      while (monitorReads === restartReads && Date.now() < restartDeadline) await Bun.sleep(100);
      expect(monitorReads).toBeGreaterThan(restartReads);
      const beforeRestart = await durableMonitor.session.snapshot();
      const originalTask = beforeRestart.events.find((event) => event.type === 'task.started');
      expect(originalTask?.type).toBe('task.started');
      expect(beforeRestart.events.some((event) => event.type === 'task.settled')).toBe(false);
      await stop();
      task = { ...task!, state: 'COMPLETED' };
      const preferenceToken = crypto.randomUUID();
      env.AUTO_AGENT_TOKEN = preferenceToken;
      child = Bun.spawn(command, { cwd: project, env, stdout: 'pipe', stderr: 'pipe' });
      errors = new Response(child.stderr).text();
      const restored = new Client({
        host: await ready(),
        auth: { basic: { username: 'auto-agent', password: preferenceToken } },
      });
      const restoredApproval = await restored.fetch('/desktop/approval');
      expect(restoredApproval.status).toBe(200);
      const restoredPolicy = await restoredApproval.json();
      expect(restoredPolicy.mode).toBe(savedApproval.mode);
      expect(restoredPolicy.revision).toBe(0);
      expect(restoredPolicy.configRevision).toBe(savedApproval.configRevision);
      const restoredMonitor = restored.sessions.attach(durableMonitor.session.state.sessionId);
      let resumedTask;
      do {
        resumedTask = (await restoredMonitor.snapshot()).events.find(
          (event) => event.type === 'task.settled',
        );
        if (resumedTask) break;
        await Bun.sleep(100);
      } while (Date.now() < restartDeadline);
      expect(resumedTask?.type).toBe('task.settled');
      if (resumedTask?.type === 'task.settled') {
        expect(resumedTask.data.status).toBe('completed');
        expect(resumedTask.data.output).toMatchObject({
          status: 'completed',
          batchId: 'MONITOR-RESTART',
        });
        if (originalTask?.type === 'task.started')
          expect(resumedTask.data.taskId).toBe(originalTask.data.taskId);
      }
      expect(writes).toHaveLength(2);
      tracking = false;
      if (mode === 'start') {
        await stop();
        const disabled = await Bun.file(config).json();
        disabled.climber.enabled = false;
        await writeFile(config, JSON.stringify(disabled));
        child = Bun.spawn(command, { cwd: project, env, stdout: 'pipe', stderr: 'pipe' });
        errors = new Response(child.stderr).text();
        const offline = new Client({
          host: await ready(),
          auth: { basic: { username: 'auto-agent', password: preferenceToken } },
        });
        nextCall = calls.length;
        calls.push({
          name: 'climber_monitor',
          arguments: { batchId: 'MONITOR-TIMEOUT', experimentIds: ['LOCAL-EXP'] },
        });
        tracking = true;
        const offlineReads = monitorReads;
        const unavailable = await offline.sessions.create({ message: '未启用时不得访问厂家。' });
        await unavailable.response.result();
        const offlineTask = (await unavailable.session.snapshot()).events.find(
          (event) => event.type === 'task.settled',
        );
        expect(offlineTask?.type).toBe('task.settled');
        if (offlineTask?.type === 'task.settled')
          expect(offlineTask.data.output).toMatchObject({ status: 'configuration_changed' });
        expect(monitorReads).toBe(offlineReads);
        expect(writes).toHaveLength(2);
        tracking = false;
      }
    } finally {
      releaseKnowledge();
      const stderr = await stop();
      await mock.stop(true);
      await vendor.stop(true);
      await rm(temporary, { recursive: true, force: true, maxRetries: 5 });
      expect(stderr).not.toContain('Queue delivery failed at the transport (loop 2)');
    }
  }, 180000);
