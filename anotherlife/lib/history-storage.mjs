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
  // 用已经验过的压缩块做有界 LRU。解析结果每次重建，不与可能被回退、编辑的对象共享。
  // 文件是否已写入与缓存是否容得下是两件事；只记录实际验过或成功提交过的摘要。
  const verified = new Set();
  function remember(key, bytes) {
    verified.delete(key); verified.add(key);
    if (verified.size > 4096) verified.delete(verified.values().next().value);
    if (cache.has(key)) { cached -= cache.get(key).length; cache.delete(key); }
    if (bytes.length > cacheBytes) return;
    cache.set(key, bytes); cached += bytes.length;
    while (cached > cacheBytes && cache.size) { const key = cache.keys().next().value; cached -= cache.get(key).length; cache.delete(key); }
  }
  async function segment(ref, owner) {
    const key = owner + ':' + ref.hash;
    let bytes = cache.get(key);
    const cold = !bytes;
    if (cold) {
      verified.delete(key); // 磁盘复核失败时，不能再用历史成功记录代替该文件。
      const chunk = await read(file(owner, ref.hash));
      if (!chunk || chunk.format !== FORMAT || chunk.codec !== 'gzip-base64' || typeof chunk.data !== 'string') throw new Error('历史分段缺失或格式错误：' + ref.hash);
      bytes = Buffer.from(chunk.data, 'base64');
    }
    const text = gunzipSync(bytes, {maxOutputLength: 64 * 1024 * 1024}).toString('utf8');
    if (cold && digest(text) !== ref.hash) throw new Error('历史分段校验失败：' + ref.hash);
    const rows = JSON.parse(text);
    if (!Array.isArray(rows) || rows.length !== ref.count) throw new Error('历史分段条数不符');
    remember(key, bytes);
    return rows;
  }
  function size(value) {
    const archive = value?._historyArchive;
    if (!archive) return value?.transcript?.length || 0;
    if (archive.format !== FORMAT || !Array.isArray(archive.chunks) || !Array.isArray(value.transcript) || !Number.isSafeInteger(archive.count) || archive.count < 0) throw new Error('历史索引格式错误');
    let count = 0;
    for (const ref of archive.chunks) {
      if (!Number.isSafeInteger(ref?.count) || ref.count < 1 || ref.count > pageSize) throw new Error('历史分段范围无效');
      file(archive.owner, ref.hash); count += ref.count;
    }
    if (count !== archive.count) throw new Error('历史索引条数不符');
    return count + value.transcript.length;
  }
  // 只返回一个消息数组，不制造可误存为主档的半份状态。绝对下标区间 [from,to)。
  async function readWindow(value, from, to) {
    const archive = value?._historyArchive, length = size(value), rows = [];
    if (!Number.isSafeInteger(from) || from < 0 || !Number.isSafeInteger(to) || to < from || to > length) throw Error('历史页范围无效');
    let at = 0;
    for (const ref of archive?.chunks || []) {
      if (at >= to) break;
      if (at + ref.count > from) rows.push(...(await segment(ref, archive.owner)).slice(Math.max(0,from-at), to-at));
      at += ref.count;
    }
    if (to > at) rows.push(...value.transcript.slice(Math.max(0,from-at),to-at));
    if (rows.length !== to-from) throw Error('历史页长度不符');
    return rows;
  }
  return {
    size, readWindow,
    async hydrate(value) {
      if (!value?._historyArchive) return value;
      const result = {...value, transcript: await readWindow(value, 0, size(value))};
      delete result._historyArchive;
      return result;
    },
    async prepare(value, gameId = value?.gameId || '') {
      if (!Array.isArray(value?.transcript) || value.transcript.length < pageSize * 2 + keep) return value;
      const owner = ownerOf(gameId), count = Math.floor((value.transcript.length - keep) / pageSize) * pageSize;
      const chunks = [];
      for (let offset = 0; offset < count; offset += pageSize) {
        const rows = value.transcript.slice(offset, offset + pageSize), text = JSON.stringify(rows), hash = digest(text);
        const cacheKey = owner + ':' + hash;
        if (!verified.has(cacheKey)) {
          // 先写所有不可变分段，调用方最后才原子写入主档。中断至多遗留无引用分段，不损坏旧档。
          const bytes = gzipSync(text);
          await write(file(owner, hash), {format: FORMAT, codec: 'gzip-base64', data: bytes.toString('base64')});
          remember(cacheKey, bytes);
        }
        chunks.push({hash, count: rows.length});
      }
      return {...value, transcript: value.transcript.slice(count), _historyArchive: {format: FORMAT, owner, count, chunks}};
    },
    clear() { verified.clear(); cache.clear(); cached = 0; },
  };
}
