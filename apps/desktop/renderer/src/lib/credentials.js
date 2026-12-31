/**
 * Names of headers, parameters and fields whose values are probably credentials. The backend (CredentialNames.java) and
 * Electron (agent-bridge.js) use the same ones. Change them together.
 */
export const CREDENTIAL =
  /authorization|cookie|token|secret|passw|pwd|api[-_]?key|access[-_]?key|credential|signature|session[-_]?id|^x-auth|^(?:auth|key|sig|jwt|pin|otp)$/i;

export const LEFT_OUT = '(left out)';

const decode = (text) => {
  try {
    return decodeURIComponent(text.replaceAll('+', ' '));
  } catch {
    return text;
  }
};

/** Leaves out the values of credential parameters, and a user and password before the host. */
export function redactUrl(url) {
  return redactPairs(url.replace(/^([a-z][a-z0-9+.-]*:\/\/)[^/?#@]*@/i, '$1'), /([?&#])([^=&#]+)=([^&#]*)/g);
}

const redactPairs = (text, pattern) =>
  text.replace(pattern, (pair, before, name, value) =>
    value && CREDENTIAL.test(decode(name)) ? `${before}${name}=${encodeURIComponent(LEFT_OUT)}` : pair,
  );

/** Leaves out credentials in a body or a message: JSON, forms, multipart and XML, also when it was cut short. */
export function redactText(text, contentType = '') {
  if (!text) return text;
  let result = redactJson(text);
  if (/x-www-form-urlencoded/i.test(contentType)) result = redactPairs(result, /(^|&)([^=&]+)=([^&]*)/g);
  return result
    .replace(/(name="([^"]*)"(?:\r?\n[^\r\n]+)*\r?\n\r?\n)([\s\S]*?)(?=\r?\n--|$)/g, (part, head, name) =>
      CREDENTIAL.test(name) ? head + LEFT_OUT : part,
    )
    .replace(/<([\w:.-]+)((?:\s[^<>]*)?)>([^<]+)(?=<\/\1>|$)/g, (part, name, attributes) =>
      CREDENTIAL.test(name.split(':').pop()) ? `<${name}${attributes}>${LEFT_OUT}` : part,
    )
    .replace(/https?:\/\/[^\s"'<>\\]+/gi, redactUrl)
    .replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, `$1 ${LEFT_OUT}`)
    .replace(/\beyJ[\w-]+\.[\w-]+\.[\w-]*/g, LEFT_OUT); // a JSON Web Token
}

/** Works on the text, so that numbers keep every digit and a body that was cut short is covered too. */
function redactJson(text) {
  const key = /"((?:[^"\\]|\\.)*)"\s*:\s*/g;
  let result = '';
  let done = 0;
  for (let match = key.exec(text); match; match = key.exec(text)) {
    if (!CREDENTIAL.test(match[1])) continue;
    const start = key.lastIndex;
    const end = valueEnd(text, start);
    // These say whether there is one, not what it is.
    if (!/^(?:true|false|null|"")?$/.test(text.slice(start, end))) {
      result += `${text.slice(done, start)}"${LEFT_OUT}"`;
      done = end;
    }
    key.lastIndex = end;
  }
  return result + text.slice(done);
}

/** Where the JSON value that starts at `start` ends, or the end of the text when it was cut short. */
function valueEnd(text, start) {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++;
      if (depth === 0) return Math.min(i + 1, text.length);
    } else if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (depth === 0) return i;
      if (--depth === 0) return i + 1;
    } else if (depth === 0 && /[\s,]/.test(c)) return i;
  }
  return text.length;
}
