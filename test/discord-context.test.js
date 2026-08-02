const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildDiscordInput,
  buildTranscript,
  getRawUserMessage,
  uniqueMessages,
} = require('../src/discord-context');

function createMessage({
  id,
  content,
  timestamp,
  authorName = 'alice',
  bot = false,
  referencedMessage = null,
}) {
  return {
    id,
    content,
    createdTimestamp: timestamp,
    author: {
      bot,
      username: authorName,
      globalName: null,
      displayName: authorName,
    },
    member: null,
    attachments: new Map(),
    reference: referencedMessage ? { messageId: referencedMessage.id } : null,
    fetchReference: async () => referencedMessage,
    channel: { messages: { fetch: async () => new Map() } },
  };
}

test('Botへのメンションだけを本文から取り除く', () => {
  assert.equal(getRawUserMessage('<@123> 質問 <@!123>', '123'), '質問');
});

test('重複メッセージを除去し、発言者情報付きで整形する', () => {
  const first = createMessage({ id: '1', content: 'こんにちは', timestamp: 1 });
  const second = createMessage({
    id: '2',
    content: 'どうしましたか',
    timestamp: 2,
    authorName: 'bot',
    bot: true,
  });
  const unique = uniqueMessages([first, second, first]);

  assert.equal(unique.length, 2);
  const transcript = buildTranscript(unique, '999');
  assert.match(transcript, /\[User: alice\]/);
  assert.match(transcript, /\[Bot: bot\]/);
});

test('offでも直接の返信先を文脈へ含める', async () => {
  const referenced = createMessage({
    id: '1',
    content: '対象のメッセージ',
    timestamp: 1,
    authorName: 'bob',
  });
  const current = createMessage({
    id: '2',
    content: '<@999> これはどういう意味？',
    timestamp: 2,
    referencedMessage: referenced,
  });

  const input = await buildDiscordInput(current, {
    botUserId: '999',
    contextMode: 'off',
  });

  assert.equal(input.length, 2);
  assert.match(input[0].content, /対象のメッセージ/);
  assert.match(input[1].content, /これはどういう意味？/);
});

test('recentでは同じチャンネルの人間同士の会話を文脈へ含める', async () => {
  const now = Date.now();
  const first = createMessage({
    id: '1',
    content: '今夜の集合は20時です',
    timestamp: now - 60_000,
    authorName: 'bob',
  });
  const second = createMessage({
    id: '2',
    content: '場所は駅前です',
    timestamp: now - 30_000,
    authorName: 'carol',
  });
  const current = createMessage({
    id: '3',
    content: '<@999> 集合についてまとめて',
    timestamp: now,
  });
  current.channel.messages.fetch = async () =>
    new Map([
      [second.id, second],
      [first.id, first],
    ]);

  const input = await buildDiscordInput(current, {
    botUserId: '999',
    contextMode: 'recent',
  });

  assert.equal(input.length, 2);
  assert.match(input[0].content, /今夜の集合は20時です/);
  assert.match(input[0].content, /場所は駅前です/);
  assert.match(input[1].content, /集合についてまとめて/);
});
