import { formatJson } from './json';

// Values that change on every call, so a comparison can leave them out.
const VOLATILE_KEY = /(^|_|-)(id|uuid|guid)$|Id$|(^|_|-)(created|updated|modified|timestamp|time|date|expires?|nonce|etag|token|traceId|requestId)(_?at)?$|At$/i;
const VOLATILE_VALUE = [
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/,
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
];

/**
 * The text of a body as it is compared: JSON is indented the same way on both sides. With `ignoreVolatile`, ids,
 * times and UUIDs become placeholders, so two calls that differ only in those compare equal.
 */
export function comparable(text, ignoreVolatile = false) {
  if (text == null) return '';
  const formatted = formatJson(text);
  if (formatted === null) return text;
  if (!ignoreVolatile) return formatted;
  return formatted
    .split('\n')
    .map((line) => {
      const match = line.match(/^(\s*)"((?:[^"\\]|\\.)*)": (.*?)(,?)$/);
      if (match) {
        const [, indent, key, value, comma] = match;
        if (isScalar(value) && (VOLATILE_KEY.test(key) || isVolatileValue(value))) return `${indent}"${key}": "…"${comma}`;
        return line;
      }
      const item = line.match(/^(\s*)(.*?)(,?)$/);
      return isScalar(item[2]) && isVolatileValue(item[2]) ? `${item[1]}"…"${item[3]}` : line;
    })
    .join('\n');
}

const isScalar = (value) => value !== '' && !/^[{[]/.test(value);

function isVolatileValue(value) {
  const text = value.startsWith('"') ? value.slice(1, -1) : value;
  return VOLATILE_VALUE.some((pattern) => pattern.test(text));
}

/** How many lines were added and removed between two texts, by their longest common run of lines. */
export function countChanges(before, after) {
  const a = before.split('\n');
  const b = after.split('\n');
  // Large bodies are compared only roughly, by which lines appear in both, to stay fast.
  if (a.length * b.length > 4_000_000) {
    const counts = new Map();
    a.forEach((line) => counts.set(line, (counts.get(line) ?? 0) + 1));
    let common = 0;
    b.forEach((line) => {
      if (counts.get(line) > 0) {
        counts.set(line, counts.get(line) - 1);
        common += 1;
      }
    });
    return { added: b.length - common, removed: a.length - common };
  }
  let previous = new Uint32Array(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    const current = new Uint32Array(b.length + 1);
    for (let j = 1; j <= b.length; j += 1) {
      current[j] = a[i - 1] === b[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1]);
    }
    previous = current;
  }
  const common = previous[b.length];
  return { added: b.length - common, removed: a.length - common };
}
