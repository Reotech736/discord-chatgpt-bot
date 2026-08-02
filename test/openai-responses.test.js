const test = require('node:test');
const assert = require('node:assert/strict');
const { createAssistantResponse } = require('../src/openai-responses');

test('Responses APIの通常応答を返す', async () => {
  const requests = [];
  const client = {
    responses: {
      create: async (request) => {
        requests.push(request);
        return { output: [], output_text: '回答です', usage: { total_tokens: 3 } };
      },
    },
  };
  const usages = [];

  const result = await createAssistantResponse({
    client,
    model: 'gpt-5.6-terra',
    input: [{ role: 'user', content: '質問' }],
    safetyIdentifier: 'safe-id',
    executeFetchUrl: async () => '',
    onUsage: (usage) => usages.push(usage),
  });

  assert.equal(result, '回答です');
  assert.equal(requests[0].store, false);
  assert.equal(requests[0].safety_identifier, 'safe-id');
  assert.equal(usages.length, 1);
});

test('function callとreasoning itemを次のリクエストへ引き継ぐ', async () => {
  const requests = [];
  const reasoningItem = { type: 'reasoning', id: 'reasoning-1' };
  const functionCall = {
    type: 'function_call',
    name: 'fetch_url',
    call_id: 'call-1',
    arguments: '{"url":"https://example.com"}',
  };
  const responses = [
    { output: [reasoningItem, functionCall], output_text: '', usage: {} },
    { output: [], output_text: '取得結果を要約しました', usage: {} },
  ];
  const client = {
    responses: {
      create: async (request) => {
        requests.push(structuredClone(request));
        return responses.shift();
      },
    },
  };

  const result = await createAssistantResponse({
    client,
    model: 'gpt-5.6-terra',
    input: [{ role: 'user', content: 'URLを要約して' }],
    safetyIdentifier: 'safe-id',
    executeFetchUrl: async (url) => `本文: ${url}`,
  });

  assert.equal(result, '取得結果を要約しました');
  assert.deepEqual(requests[1].input[1], reasoningItem);
  assert.deepEqual(requests[1].input[2], functionCall);
  assert.deepEqual(requests[1].input[3], {
    type: 'function_call_output',
    call_id: 'call-1',
    output: '本文: https://example.com',
  });
});
