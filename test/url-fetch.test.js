const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createPinnedLookup,
  htmlToText,
  isPublicIp,
  readBodyWithLimit,
  validatePublicUrl,
} = require('../src/url-fetch');

test('固定DNS resolverは単一・複数アドレス形式へ対応する', async () => {
  const selected = { address: '1.1.1.1', family: 4 };
  const lookup = createPinnedLookup(selected);
  const single = await new Promise((resolve, reject) => {
    lookup('example.com', {}, (error, address, family) => {
      if (error) reject(error);
      else resolve({ address, family });
    });
  });
  const all = await new Promise((resolve, reject) => {
    lookup('example.com', { all: true }, (error, addresses) => {
      if (error) reject(error);
      else resolve(addresses);
    });
  });

  assert.deepEqual(single, selected);
  assert.deepEqual(all, [selected]);
});

test('プライベート・予約済みIPを拒否する', () => {
  assert.equal(isPublicIp('127.0.0.1'), false);
  assert.equal(isPublicIp('10.0.0.1'), false);
  assert.equal(isPublicIp('169.254.169.254'), false);
  assert.equal(isPublicIp('192.168.1.1'), false);
  assert.equal(isPublicIp('::1'), false);
  assert.equal(isPublicIp('fc00::1'), false);
  assert.equal(isPublicIp('::ffff:127.0.0.1'), false);
});

test('公開IPを許可する', () => {
  assert.equal(isPublicIp('1.1.1.1'), true);
  assert.equal(isPublicIp('8.8.8.8'), true);
  assert.equal(isPublicIp('2606:4700:4700::1111'), true);
});

test('URLのプロトコルと接続先を検証する', async () => {
  await assert.rejects(validatePublicUrl('file:///etc/passwd'), /httpまたはhttps/);
  await assert.rejects(validatePublicUrl('http://127.0.0.1/'), /公開ネットワーク以外/);
  await assert.rejects(validatePublicUrl('http://169.254.169.254/'), /公開ネットワーク以外/);
});

test('HTMLからscriptとstyleを除去する', () => {
  const result = htmlToText(
    '<style>.hidden{}</style><p>Hello &amp; world</p><script>alert(1)</script>',
  );
  assert.equal(result, 'Hello & world');
});

test('Fetch Responseの本文を読み込む', async () => {
  const response = new Response('本文です', {
    headers: { 'content-type': 'text/plain' },
  });
  assert.equal(await readBodyWithLimit(response), '本文です');
});
