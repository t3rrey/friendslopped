// JSON snapshots of game state. Engines keep Maps and Sets, which plain JSON.stringify drops,
// so these are encoded as tagged objects. Functions are skipped; engines restore them in `restore`.

const MAP = '$map';
const SET = '$set';

export function encode(value: unknown): unknown {
  if (value instanceof Map) return { [MAP]: [...value].map(([k, v]) => [encode(k), encode(v)]) };
  if (value instanceof Set) return { [SET]: [...value].map(encode) };
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (typeof v !== 'function' && v !== undefined) out[k] = encode(v);
    }
    return out;
  }
  return value;
}

export function decode(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (MAP in obj) return new Map((obj[MAP] as [unknown, unknown][]).map(([k, v]) => [decode(k), decode(v)]));
    if (SET in obj) return new Set((obj[SET] as unknown[]).map(decode));
    return Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, decode(v)]));
  }
  return value;
}
