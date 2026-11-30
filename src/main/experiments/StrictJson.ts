import { StoreError } from '../store/storage-io';

/**
 * 严格 JSON：拒绝重复键（同键不同载荷是最典型的伪造手法）、拒绝注释与尾部垃圾。
 * 用自写下降解析器而不是 JSON.parse + 文本启发式，避免“看起来检查过”。
 */
export function parseStrictJson(text: string, maxBytes = 8 * 1024 * 1024): unknown {
  if (typeof text !== 'string' || Buffer.byteLength(text) > maxBytes) throw new StoreError('EXPERIMENT_JSON_TOO_LARGE');
  let index = 0;
  const fail = (code: string): never => {
    throw new StoreError(code);
  };
  const skip = () => {
    while (index < text.length && /[\s\uFEFF]/.test(text[index])) index += 1;
  };
  const parseValue = (depth: number): unknown => {
    if (depth > 64) fail('EXPERIMENT_JSON_TOO_DEEP');
    skip();
    const ch = text[index];
    if (ch === '{') return parseObject(depth + 1);
    if (ch === '[') return parseArray(depth + 1);
    if (ch === '"') return parseString();
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber();
    if (text.startsWith('true', index)) {
      index += 4;
      return true;
    }
    if (text.startsWith('false', index)) {
      index += 5;
      return false;
    }
    if (text.startsWith('null', index)) {
      index += 4;
      return null;
    }
    return fail('EXPERIMENT_JSON_INVALID');
  };
  const parseObject = (depth: number): Record<string, unknown> => {
    index += 1;
    const out: Record<string, unknown> = Object.create(null);
    const keys = new Set<string>();
    skip();
    if (text[index] === '}') {
      index += 1;
      return out;
    }
    for (;;) {
      skip();
      if (text[index] !== '"') fail('EXPERIMENT_JSON_INVALID');
      const key = parseString();
      if (keys.has(key)) fail('EXPERIMENT_JSON_DUPLICATE_KEY');
      keys.add(key);
      skip();
      if (text[index] !== ':') fail('EXPERIMENT_JSON_INVALID');
      index += 1;
      out[key] = parseValue(depth);
      skip();
      if (text[index] === ',') {
        index += 1;
        continue;
      }
      if (text[index] === '}') {
        index += 1;
        return out;
      }
      return fail('EXPERIMENT_JSON_INVALID');
    }
  };
  const parseArray = (depth: number): unknown[] => {
    index += 1;
    const out: unknown[] = [];
    skip();
    if (text[index] === ']') {
      index += 1;
      return out;
    }
    for (;;) {
      out.push(parseValue(depth));
      skip();
      if (text[index] === ',') {
        index += 1;
        continue;
      }
      if (text[index] === ']') {
        index += 1;
        return out;
      }
      return fail('EXPERIMENT_JSON_INVALID');
    }
  };
  const parseString = (): string => {
    index += 1;
    let out = '';
    for (;;) {
      const ch = text[index];
      if (ch === undefined) fail('EXPERIMENT_JSON_INVALID');
      if (ch === '"') {
        index += 1;
        return out;
      }
      if (ch === '\\') {
        const next = text[index + 1];
        const map: Record<string, string> = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (next === 'u') {
          const hex = text.slice(index + 2, index + 6);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail('EXPERIMENT_JSON_INVALID');
          out += String.fromCharCode(parseInt(hex, 16));
          index += 6;
          continue;
        }
        if (!Object.prototype.hasOwnProperty.call(map, next ?? '')) fail('EXPERIMENT_JSON_INVALID');
        out += map[next];
        index += 2;
        continue;
      }
      if (ch < ' ') fail('EXPERIMENT_JSON_INVALID');
      out += ch;
      index += 1;
    }
  };
  const parseNumber = (): number => {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(index));
    if (!match) fail('EXPERIMENT_JSON_INVALID');
    index += match![0].length;
    const value = Number(match![0]);
    if (!Number.isFinite(value)) fail('EXPERIMENT_JSON_INVALID');
    return value;
  };
  const value = parseValue(0);
  skip();
  if (index !== text.length) fail('EXPERIMENT_JSON_TRAILING');
  return value;
}
