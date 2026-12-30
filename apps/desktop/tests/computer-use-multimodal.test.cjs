'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const RuntimeExecutor = require('../core-snapshot/src/ai/executors/RuntimeExecutor.js');
const OpenRouterMapper = require('../core-snapshot/src/ai/providers/openrouter/OpenRouterMapper.js');

function append(result) {
  const request = { messages: [] };
  const executor = {
    computerUseAttachment: RuntimeExecutor.prototype.computerUseAttachment,
    boundContent(row) { return typeof row.result === 'string' ? row.result : JSON.stringify(row.result); },
  };
  RuntimeExecutor.prototype.appendToolMessages.call(executor, request, { content: '', toolCalls: [{ id: 'call-1', name: 'computer_use_observe', arguments: {} }] }, [result]);
  return request.messages;
}

test('Core turns attach only bounded, verified Computer-Use PNGs as transient multimodal input', () => {
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZuoAAAAASUVORK5CYII=';
  const result = { toolCallId: 'call-1', name: 'computer_use_observe', result: JSON.stringify({
    ok: true, visionCapability: 'verified', __damarComputerUseImage: `data:image/png;base64,${image}`, capture: { width: 64, height: 64 },
  }) };
  const messages = append(result);
  assert.equal(messages.length, 3);
  assert.equal(messages[1].role, 'tool');
  assert.doesNotMatch(messages[1].content, /__damarComputerUseImage/);
  assert.equal(messages[2].role, 'user');
  assert.match(messages[2].content[0].text, /untrusted environmental data/i);
  assert.equal(messages[2].content[1].image_url.url, `data:image/png;base64,${image}`);
  const request = new OpenRouterMapper().toRequest({ model: 'offline-fixture', messages, stream: true });
  assert.deepEqual(request.messages[2].content[1], messages[2].content[1], 'canonical OpenAI-compatible mapper carries the image part without rewriting it');
});

test('Core multimodal bridge fails closed for unverified models, malformed images and unrelated tools', () => {
  // Valid PNG bytes make the capability gate the only reason this case is refused.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ZuoAAAAASUVORK5CYII=';
  for (const row of [
    { name: 'computer_use_observe', result: JSON.stringify({ ok: true, visionCapability: 'unverified', __damarComputerUseImage: png }) },
    { name: 'computer_use_observe', result: JSON.stringify({ ok: true, visionCapability: 'verified', __damarComputerUseImage: 'data:image/png;base64,not valid!' }) },
    { name: 'computer_use_observe', result: JSON.stringify({ ok: true, visionCapability: 'verified', __damarComputerUseImage: `data:image/png;base64,${'A'.repeat(4 * 1024 * 1024 + 1)}` }) },
  ]) {
    const messages = append({ toolCallId: 'call-1', ...row });
    assert.equal(messages.length, 2, 'no image user-message is appended');
    assert.equal(messages[1].role, 'tool');
    assert.doesNotMatch(messages[1].content, /__damarComputerUseImage/);
  }
  const unrelated = append({ toolCallId: 'call-1', name: 'workspace_read', result: JSON.stringify({ ok: true, visionCapability: 'verified', __damarComputerUseImage: png }) });
  assert.equal(unrelated.length, 2, 'unrelated tool output never becomes an image attachment');
});
