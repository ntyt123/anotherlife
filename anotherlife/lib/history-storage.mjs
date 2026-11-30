import {createHash} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';
const digest = text => createHash('sha256').update(text).digest('hex');
const FORMAT = 'anotherlife-history-v1';
function ownerOf(gameId) {
  const raw = String(gameId || 'game');
  return raw.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80) + '-' + digest(raw).slice(0, 12);
}
// 固定分段不随新轮次移动；主档保留40～79条最近消息。段落是不可变、可逆压缩的完整原记录。
export function createHistoryStorage({read, write, directory, pageSize = 40, keep = 40, cacheBytes = 24 * 1024 * 1024}) {
  const cache = new Map();
  let cached = 0;
  const file = (owner, hash) => {
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(String(owner || '')) || !/^[a-f0-9]{64}$/.test(hash)) throw new Error('历史分段编号无效');
    return directory + 'simulator-' + owner + '-history-' + hash + '.json';
  };
  function remember(key, text) {
    if (cache.has(key)) { cached -= cache.get(key).length * 2; cache.delete(key); }
    cache.set(key, text); cached += text.length * 2;
    while (cached > cacheBytes && cache.size) { const key = cache.keys().next().value; cached -= cache.get(key).length * 2; cache.delete(key); }
  }
  async function segment(ref, owner) {
    const cacheKey = owner + ':' + ref.hash;
    let text = cache.get(cacheKey);
    if (text == null) {
      const chunk = await read(file(owner, ref.hash));
      if (!chunk || chunk.format !== FORMAT || chunk.codec !== 'gzip-base64' || typeof chunk.data !== 'string') throw new Error('历史分段缺失或格式错误：' + ref.hash);
      text = gunzipSync(Buffer.from(chunk.data, 'base64'), {maxOutputLength: 64 * 1024 * 1024}).toString('utf8');
      if (digest(text) !== ref.hash) throw new Error('历史分段校验失败：' + ref.hash);
      remember(cacheKey, text);
    }
    const rows = JSON.parse(text);
    if (!Array.isArray(rows) || rows.length !== ref.count) throw new Error('历史分段条数不符');
    return rows;
  }
  return {
    async hydrate(value) {
      const archive = value && value._historyArchive;
      if (!archive) return value;
      if (archive.format !== FORMAT || !Array.isArray(archive.chunks) || !Array.isArray(value.transcript) || !Number.isSafeInteger(archive.count) || archive.count < 0) throw new Error('历史索引格式错误');
      const transcript = [];
      for (const ref of archive.chunks) {
        if (!Number.isSafeInteger(ref.count) || ref.count < 1 || ref.count > pageSize) throw new Error('历史分段范围无效');
        transcript.push(...await segment(ref, archive.owner));
      }
      if (transcript.length !== archive.count) throw new Error('历史索引条数不符');
      transcript.push(...value.transcript);
      const result = {...value, transcript}; delete result._historyArchive;
      return result;
    },
    async prepare(value, gameId = value?.gameId || '') {
      if (!Array.isArray(value?.transcript) || value.transcript.length < pageSize * 2 + keep) return value;
      const owner = ownerOf(gameId), count = Math.floor((value.transcript.length - keep) / pageSize) * pageSize;
      const chunks = [];
      for (let offset = 0; offset < count; offset += pageSize) {
        const rows = value.transcript.slice(offset, offset + pageSize), text = JSON.stringify(rows), hash = digest(text);
        const cacheKey = owner + ':' + hash;
        if (!cache.has(cacheKey)) {
          // 先写所有不可变分段，调用方最后才原子写入主档。中断至多遗留无引用分段，不损坏旧档。
          await write(file(owner, hash), {format: FORMAT, codec: 'gzip-base64', data: gzipSync(text).toString('base64')});
          remember(cacheKey, text);
        }
        chunks.push({hash, count: rows.length});
      }
      return {...value, transcript: value.transcript.slice(count), _historyArchive: {format: FORMAT, owner, count, chunks}};
    },
    clear() { cache.clear(); cached = 0; },
  };
}
