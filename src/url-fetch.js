const dns = require('node:dns').promises;
const ipaddr = require('ipaddr.js');
const { Agent, fetch: undiciFetch } = require('undici');

const MAX_REDIRECTS = 3;
const MAX_RESPONSE_BYTES = 1_000_000;
const MAX_RESULT_CHARACTERS = 12_000;
const REQUEST_TIMEOUT_MS = 10_000;
const ALLOWED_CONTENT_TYPES = [
  'application/json',
  'application/xhtml+xml',
  'text/html',
  'text/plain',
];

function isPublicIp(address) {
  try {
    const parsed = ipaddr.parse(address);
    if (parsed.kind() === 'ipv6' && parsed.isIPv4MappedAddress()) {
      return parsed.toIPv4Address().range() === 'unicast';
    }
    return parsed.range() === 'unicast';
  } catch {
    return false;
  }
}

async function validatePublicUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('URLの形式が正しくありません');
  }

  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('httpまたはhttpsのURLのみ取得できます');
  }
  if (url.username || url.password) {
    throw new Error('認証情報を含むURLは取得できません');
  }

  const addresses = await dns.lookup(url.hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some(({ address }) => !isPublicIp(address))) {
    throw new Error('公開ネットワーク以外のURLは取得できません');
  }

  return { url, addresses };
}

function createPinnedLookup(selected) {
  return (_hostname, options, callback) => {
    if (options?.all) {
      callback(null, [selected]);
      return;
    }
    callback(null, selected.address, selected.family);
  };
}

function createPinnedDispatcher(addresses) {
  return new Agent({
    connect: { lookup: createPinnedLookup(addresses[0]) },
  });
}

async function readBodyWithLimit(response) {
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
    throw new Error('レスポンスサイズが上限を超えています');
  }
  if (!response.body) return '';

  const reader = response.body.getReader();
  const chunks = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_RESPONSE_BYTES) {
        throw new Error('レスポンスサイズが上限を超えています');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(combined);
}

function htmlToText(value) {
  return value
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchUrlContent(value, fetchImplementation = undiciFetch) {
  let target = await validatePublicUrl(value);

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const dispatcher = createPinnedDispatcher(target.addresses);
    try {
      const response = await fetchImplementation(target.url, {
        dispatcher,
        headers: {
          Accept: 'text/html,text/plain,application/xhtml+xml,application/json',
          'User-Agent': 'discord-chatgpt-bot/2.0',
        },
        redirect: 'manual',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirectCount === MAX_REDIRECTS) {
          throw new Error('リダイレクト回数が上限を超えています');
        }
        const location = response.headers.get('location');
        if (!location) throw new Error('リダイレクト先がありません');
        await response.body?.cancel();
        target = await validatePublicUrl(new URL(location, target.url).toString());
        continue;
      }

      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`URL取得時にHTTP ${response.status}が返されました`);
      }

      const contentType = (response.headers.get('content-type') || '')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!ALLOWED_CONTENT_TYPES.includes(contentType)) {
        await response.body?.cancel();
        throw new Error(`未対応のContent-Typeです: ${contentType || 'unknown'}`);
      }

      const rawBody = await readBodyWithLimit(response);
      const text = contentType === 'application/json' ? rawBody.trim() : htmlToText(rawBody);
      if (!text) throw new Error('URLからテキストを抽出できませんでした');
      return text.slice(0, MAX_RESULT_CHARACTERS);
    } finally {
      await dispatcher.close();
    }
  }

  throw new Error('URL取得が完了しませんでした');
}

module.exports = {
  MAX_RESPONSE_BYTES,
  MAX_RESULT_CHARACTERS,
  createPinnedLookup,
  fetchUrlContent,
  htmlToText,
  isPublicIp,
  readBodyWithLimit,
  validatePublicUrl,
};
