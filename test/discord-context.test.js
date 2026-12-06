const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildDiscordInput,
  buildTranscript,
  getRawUserMessage,
  uniqueMessages,
  THREAD_MAX_CONTEXT_CHARACTERS,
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

test('threadでは時間制限なしで直近100件を参照し、スレッド外の返信先を取得しない', async () => {
  const now = Date.now();
  const messages = Array.from({ length: 105 }, (_, index) => createMessage({
    id: String(index), content: `履歴-${String(index).padStart(3, '0')}`, timestamp: now - (106 - index) * 86_400_000,
  }));
  const current = createMessage({ id: 'current', content: '話を続けよう', timestamp: now,
    referencedMessage: createMessage({ id: 'outside', content: '別スレッドの話題', timestamp: 1 }) });
  current.fetchReference = async () => { assert.fail('返信チェーンは取得してはいけません'); };
  current.channel.messages.fetch = async (options) => {
    assert.equal(options.limit, 100);
    assert.equal(options.before, 'current');
    return new Map(messages.map((message) => [message.id, message]));
  };
  const input = await buildDiscordInput(current, { botUserId: '999', contextMode: 'thread' });
  assert.match(input[0].content, /履歴-005/);
  assert.match(input[0].content, /履歴-104/);
  assert.doesNotMatch(input[0].content, /履歴-004|別スレッドの話題/);
  assert.match(input[1].content, /話を続けよう/);
});

test('通常のrecentでは30分・20件の制限を維持する', async () => {
  const now = Date.now();
  const current = createMessage({ id: 'current', content: '質問', timestamp: now });
  const messages = Array.from({ length: 25 }, (_, index) => createMessage({
    id: String(index), content: `直近-${String(index).padStart(3, '0')}`, timestamp: now - (26 - index) * 1000,
  }));
  messages.push(createMessage({ id: 'old', content: '古い内容', timestamp: now - 31 * 60_000 }));
  current.channel.messages.fetch = async (options) => {
    assert.equal(options.limit, 50);
    return new Map(messages.map((message) => [message.id, message]));
  };
  const input = await buildDiscordInput(current, { botUserId: '999', contextMode: 'recent' });
  assert.match(input[0].content, /直近-005/);
  assert.doesNotMatch(input[0].content, /直近-004|古い内容/);
});

test('スレッドの長い履歴は新しい側を優先し、文字数を制限する', () => {
  const messages = Array.from({ length: 100 }, (_, index) => createMessage({
    id: String(index), content: `履歴-${index}:` + 'あ'.repeat(1000), timestamp: index + 1,
  }));
  const transcript = buildTranscript(messages, '999', THREAD_MAX_CONTEXT_CHARACTERS);
  assert.match(transcript, /履歴-99:/);
  assert.doesNotMatch(transcript, /履歴-0:/);
  assert.ok(transcript.length <= THREAD_MAX_CONTEXT_CHARACTERS);
});

test('最新の投稿だけで文字数上限を超えても、履歴全体を空にしない', () => {
  const messages = [createMessage({ id: '1', content: '直近の内容' + 'あ'.repeat(1000), timestamp: 1 })];
  const transcript = buildTranscript(messages, '999', 100);
  assert.equal(transcript.length, 100);
  assert.match(transcript, /直近の内容/);
});
