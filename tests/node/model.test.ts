import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { APICallError, generateText, streamText, wrapLanguageModel } from 'ai';
import { modelErrorMiddleware } from '../../corax/lib/model/errors';
import { imageAttachments } from '../../corax/lib/model/image-attachments';

test('provider receives images and follow-up text but not historical document attachments', async () => {
  let calls = 0;
  const provider = createOpenAICompatible({
    name: 'fixture',
    baseURL: 'http://fixture.invalid',
    fetch: (async (_url, init) => {
      calls++;
      const wire = String(init?.body);
      assert.ok(!wire.includes('file_data'));
      assert.ok(!wire.includes('PRIVATE_DOCUMENT'));
      assert.ok(!wire.includes('unverified.invalid'));
      assert.ok(wire.includes('image_url'));
      assert.ok(wire.includes('继续'));
      return Response.json({
        id: 'ok',
        created: 1,
        model: 'fixture',
        choices: [
          { index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' },
        ],
      });
    }) as typeof fetch,
  });
  const model = wrapLanguageModel({
    model: provider.chatModel('fixture'),
    middleware: imageAttachments,
  });
  const result = await generateText({
    model,
    maxRetries: 0,
    messages: [
      {
        role: 'user',
        content: [
          {
            type: 'file',
            mediaType: 'application/pdf',
            filename: 'PRIVATE_DOCUMENT.pdf',
            data: new Uint8Array([1, 2, 3]),
          },
          {
            type: 'file',
            mediaType: 'image/png',
            data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
          },
        ],
      },
      { role: 'assistant', content: '收到' },
      { role: 'user', content: '继续' },
    ],
  });
  assert.equal(result.text, 'ok');
  assert.equal(calls, 1);
  await model.doGenerate({
    prompt: [
      {
        role: 'user',
        content: [
          {
            type: 'file',
            mediaType: 'image/png',
            data: { type: 'url', url: new URL('https://unverified.invalid/file') },
          },
          {
            type: 'file',
            mediaType: 'image/png',
            data: { type: 'data', data: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) },
          },
          { type: 'text', text: '继续' },
        ],
      },
    ],
  });
  assert.equal(calls, 2);
});

for (const status of [401, 403, 400]) {
  test(`model error reporting follows HTTP ${status}, not a provider name or a missing key`, async () => {
    const provider = createOpenAICompatible({
      name: 'private-fixture',
      baseURL: 'http://127.0.0.1/private/v1',
      fetch: (async (_url, init) => {
        assert.equal(new Headers(init?.headers).get('authorization'), null);
        return Response.json(
          { error: { message: 'fixture failure', type: 'fixture' } },
          { status },
        );
      }) as typeof fetch,
    });
    const model = wrapLanguageModel({
      model: provider.chatModel('arbitrary-private-model'),
      middleware: modelErrorMiddleware,
    });
    await assert.rejects(
      generateText({ model, prompt: 'local fixture', maxRetries: 0 }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.ok(APICallError.isInstance(error));
        assert.equal(error.statusCode, status);
        assert.match(
          error.message,
          status === 400 ? /fixture failure/ : new RegExp(`HTTP ${status}`),
        );
        return true;
      },
    );
    const result = streamText({ model, prompt: 'local fixture', maxRetries: 0, onError() {} });
    const errors: unknown[] = [];
    for await (const part of result.fullStream) if (part.type === 'error') errors.push(part.error);
    assert.equal(errors.length, 1);
    assert.ok(APICallError.isInstance(errors[0]));
    assert.equal(errors[0].statusCode, status);
    assert.match(
      errors[0].message,
      status === 400 ? /fixture failure/ : new RegExp(`HTTP ${status}`),
    );
  });
}
