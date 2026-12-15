import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const context = vm.createContext({ window:{}, TextDecoder, setTimeout, clearTimeout });
vm.runInContext(readFileSync(new URL('../public/ai-stream.js', import.meta.url), 'utf8'), context);
const { readResponse } = context.window.PrismAiStream;
const stream = (body) => new Response(body, { headers:{ 'Content-Type':'text/event-stream; charset=utf-8' } });
const event = (name, data) => `event: ${name}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;

test('Prism 流只转发公开阶段与正文，UTF-8 跨包且整个终稿只接收一次', async () => {
  const bytes = Buffer.from(': keepalive\r\n\r\n'
    + event('phase', { phase:'model' })
    + event('tool_call', { text:'忽略' })
    + event('phase', { phase:'unknown' })
    + event('delta', { text:'中文🙂' })
    + 'event: done\r\ndata: {"message":\r\ndata: "核验终稿"}\r\n\r\n'
    + event('done', { message:'重复' }));
  let cleaned = false;
  const body = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 2) controller.enqueue(bytes.subarray(i, i + 2));
    },
    cancel() { cleaned = true; },
  });
  const phases = [];
  const deltas = [];
  const final = await readResponse(stream(body), { onDelta: x => deltas.push(x), onPhase: x => phases.push(x) });
  assert.deepEqual(phases, ['model']);
  assert.deepEqual(deltas, ['中文🙂']);
  assert.equal(final.message, '核验终稿');
  assert.equal(cleaned, true);
});

test('支持非流式 JSON；SSE 缺终稿、JSON 格式损坏和含 error 的流都不能误判完成', async () => {
  const legacy = await readResponse(Response.json({ message:'JSON' }));
  assert.deepEqual(legacy, { message:'JSON' });
  await assert.rejects(readResponse(stream(event('delta', { text:'片段' }))), /before completion/);
  await assert.rejects(readResponse(stream('event: done\ndata: {"message":\n\n')), /before completion/);
  await assert.rejects(readResponse(stream(event('error', { error:'公开错误' }))),
    error => error.publicMessage === '公开错误');
});

test('取消等待中的流会取消 body，并阻止旧响应继续写入', async () => {
  let cleaned = false;
  const body = new ReadableStream({ cancel() { cleaned = true; } });
  const controller = new AbortController();
  const pending = readResponse(stream(body), { signal:controller.signal });
  controller.abort();
  await assert.rejects(pending, { name:'AbortError' });
  assert.equal(cleaned, true);
});
