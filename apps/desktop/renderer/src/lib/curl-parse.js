import { MAX_TIMEOUT_SECONDS } from '@/features/requests/checks';
import { AUTO_CONTENT_TYPES, BLANK_DEFINITION, METHODS } from '@/features/requests/definition';

/** Whether pasted text is a cURL command rather than a URL. */
export const isCurl = (text) => /^\s*(?:\$\s+)?curl(?:\.exe)?\s/i.test(text);

export class CurlError extends Error {}

/**
 * Turns a cURL command, as copied from a browser or documentation, into a request. Understands Bash, Windows
 * Command Prompt and PowerShell quoting.
 *
 * Returns { definition, notes }, where notes name anything that could not be carried over.
 * Throws a CurlError when the text is not a usable command.
 */
export function parseCurl(text) {
  if (!isCurl(text)) throw new CurlError('This does not start with "curl".');
  const command = readOptions(tokenize(text).slice(1));
  if (!command.url) throw new CurlError('The command has no URL.');
  return toRequest(command);
}

// --- splitting the command line

const ANSI_ESCAPES = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', a: '\x07', e: '\x1b', 0: '\0' };
const END_OF_COMMAND = new Set(['|', '||', '&&', '&', ';', '>', '>>', '2>', '2>&1']);

function tokenize(source) {
  let text = source.trim().replace(/^\$\s+/, '');
  const shell = detectShell(text);
  if (shell === 'cmd') {
    // A caret escapes the next character. Before one line break it continues the line; a second one is kept.
    text = text.replace(/\^(?:(\r?\n\r?\n)|([ \t]*\r?\n)|([^]))/g, (_all, kept, continued, char) =>
      kept ? '\n' : continued ? ' ' : char,
    );
  }

  const tokens = [];
  let token = null; // null between tokens, so that '' can be a real, empty argument
  let quoted = false;
  let i = 0;
  const push = () => {
    if (token !== null) tokens.push({ text: token, quoted });
    token = null;
    quoted = false;
  };

  while (i < text.length) {
    const char = text[i];
    if (/\s/.test(char)) {
      push();
      i += 1;
    } else if (char === "'" || (char === '$' && text[i + 1] === "'")) {
      const ansi = char === '$';
      const [value, next] = ansi ? readAnsiString(text, i + 2) : readSingleQuoted(text, i + 1, shell);
      token = (token ?? '') + value;
      quoted = true;
      i = next;
    } else if (char === '"') {
      const [value, next] = readDoubleQuoted(text, i + 1, shell);
      token = (token ?? '') + value;
      quoted = true;
      i = next;
    } else if (char === '`' && /^`[ \t]*\r?\n/.test(text.slice(i))) {
      i = text.indexOf('\n', i); // PowerShell continues lines with a backtick
    } else if (char === '\\' && shell === 'bash' && i + 1 < text.length) {
      const newLine = /^\\\r?\n/.exec(text.slice(i, i + 3));
      if (newLine) {
        i += newLine[0].length;
      } else {
        token = (token ?? '') + text[i + 1];
        i += 2;
      }
    } else {
      token = (token ?? '') + char;
      i += 1;
    }
  }
  push();

  const end = tokens.findIndex((item) => !item.quoted && END_OF_COMMAND.has(item.text));
  return (end < 0 ? tokens : tokens.slice(0, end)).map((item) => item.text);
}

/** Commands that fit several shells count as Bash, which documentation uses. */
function detectShell(text) {
  if (/\^[ \t]*\r?\n/.test(text) || /^\S+\s[^'"]*\^"/.test(text)) return 'cmd';
  return /^curl\.exe\s/i.test(text) || /^[^'"]*`[ \t]*\r?\n/.test(text) ? 'powershell' : 'bash';
}

const unclosed = () => new CurlError('A quote is not closed. Check that the whole command was copied.');

function readSingleQuoted(text, start, shell) {
  let end = text.indexOf("'", start);
  // PowerShell writes a single quote inside single quotes as two.
  while (shell === 'powershell' && end >= 0 && text[end + 1] === "'") end = text.indexOf("'", end + 2);
  if (end < 0) throw unclosed();
  const value = text.slice(start, end);
  return [shell === 'powershell' ? value.replaceAll("''", "'") : value, end + 1];
}

function readDoubleQuoted(text, start, shell) {
  let value = '';
  for (let i = start; i < text.length; i += 1) {
    if (shell === 'cmd' && text[i] === '\\') {
      // Windows programs treat backslashes as ordinary characters, except in front of a quote.
      const [run, quote] = /^\\+("?)/.exec(text.slice(i));
      const slashes = run.length - quote.length;
      value += '\\'.repeat(quote ? Math.floor(slashes / 2) : slashes);
      if (quote && slashes % 2 === 1) value += '"';
      i += slashes - (quote && slashes % 2 === 1 ? 0 : 1);
      continue;
    }
    if (text[i] === '"') return [value, i + 1];
    if (text[i] === '\\' && '"\\$`\n'.includes(text[i + 1])) {
      i += 1;
      if (text[i] !== '\n') value += text[i];
    } else {
      value += text[i];
    }
  }
  throw unclosed();
}

function readAnsiString(text, start) {
  let value = '';
  for (let i = start; i < text.length; i += 1) {
    if (text[i] === "'") return [value, i + 1];
    if (text[i] !== '\\') {
      value += text[i];
      continue;
    }
    const code = /^(?:u([0-9a-f]{1,4})|x([0-9a-f]{1,2}))/i.exec(text.slice(i + 1, i + 6));
    if (code) {
      value += String.fromCharCode(parseInt(code[1] ?? code[2], 16));
      i += code[0].length;
    } else {
      i += 1;
      value += ANSI_ESCAPES[text[i]] ?? text[i] ?? '';
    }
  }
  throw unclosed();
}

// --- reading the options

const SHORT = {
  X: 'request', H: 'header', d: 'data', F: 'form', u: 'user', G: 'get', I: 'head', b: 'cookie', A: 'user-agent',
  e: 'referer', k: 'insecure', L: 'location', s: 'silent', S: 'show-error', v: 'verbose', i: 'include', f: 'fail',
  g: 'globoff', N: 'no-buffer', o: 'output', O: 'remote-name', m: 'max-time', x: 'proxy', w: 'write-out',
  c: 'cookie-jar', E: 'cert', T: 'upload-file', K: 'config', D: 'dump-header', r: 'range', 4: 'ipv4', 6: 'ipv6',
  0: 'http1.0', '#': 'progress-bar',
};

// These change only what curl prints or how it connects, so leaving them out needs no mention.
const HARMLESS = new Set([
  'compressed', 'silent', 'show-error', 'verbose', 'include', 'fail', 'fail-with-body', 'globoff', 'no-buffer',
  'remote-name', 'progress-bar', 'ipv4', 'ipv6', 'http1.0', 'http1.1', 'http2', 'http2-prior-knowledge', 'http3',
  'no-progress-meter', 'path-as-is', 'tcp-nodelay',
]);
const HARMLESS_WITH_VALUE = new Set(['output', 'write-out', 'dump-header', 'cookie-jar', 'stderr', 'trace', 'trace-ascii']);
const FLAGS = new Set(['get', 'head', 'insecure', 'location', 'location-trusted', 'digest', 'ntlm', 'negotiate', 'anyauth', 'basic']);
const DATA = new Set(['data', 'data-raw', 'data-ascii', 'data-binary', 'data-urlencode', 'json']);

function readOptions(args) {
  const command = { url: null, method: null, get: false, headers: [], data: [], json: false, form: [], user: null, notes: [], follow: false, maxTime: null, cookies: false };
  const queue = [...args];

  const apply = (option, value) => {
    if (DATA.has(option)) {
      command.json ||= option === 'json';
      if (option !== 'data-raw' && /^@|^[^=]*@/.test(option === 'data-urlencode' ? value : value.slice(0, 1))) {
        command.notes.push(`the body from the file ${value.slice(value.indexOf('@') + 1)}`);
      } else {
        command.data.push(option === 'data-urlencode' ? encodeData(value) : value);
      }
    } else if (option === 'form' || option === 'form-string') {
      addFormField(command, value, option === 'form');
    } else if (option === 'request') command.method = value.toUpperCase();
    else if (option === 'header') addHeader(command, value);
    else if (option === 'user') command.user = value;
    else if (option === 'url') command.url ??= value;
    else if (option === 'max-time') {
      const seconds = Math.ceil(Number(value));
      if (seconds >= 1 && seconds <= MAX_TIMEOUT_SECONDS) command.maxTime = seconds;
      else command.notes.push(`--max-time ${value}`);
    } else if (option === 'cookie-jar') command.cookies = true;
    else if (option === 'user-agent') command.headers.push(['User-Agent', value]);
    else if (option === 'referer') command.headers.push(['Referer', value]);
    else if (option === 'oauth2-bearer') command.headers.push(['Authorization', `Bearer ${value}`]);
    else if (option === 'cookie') {
      if (value.includes('=')) command.headers.push(['Cookie', value]);
      else command.notes.push(`cookies from the file ${value}`);
    } else if (!HARMLESS_WITH_VALUE.has(option)) command.notes.push(`--${option}`);
  };

  while (queue.length > 0) {
    const arg = queue.shift();
    if (arg.startsWith('--') && arg.length > 2) {
      const equals = arg.indexOf('=');
      const name = equals < 0 ? arg.slice(2) : arg.slice(2, equals);
      if (readFlag(command, name)) continue;
      apply(name, equals < 0 ? (queue.shift() ?? '') : arg.slice(equals + 1));
    } else if (arg.startsWith('-') && arg.length > 1) {
      // Short options can be joined, and the last one can be joined to its value: -sSLXPOST
      for (let i = 1; i < arg.length; i += 1) {
        const name = SHORT[arg[i]] ?? arg[i];
        if (readFlag(command, name) || !SHORT[arg[i]]) continue;
        apply(name, i + 1 < arg.length ? arg.slice(i + 1) : (queue.shift() ?? ''));
        break;
      }
    } else {
      command.url ??= arg;
    }
  }
  return command;
}

/** Handles an option that takes no value. Returns false if it takes one. */
function readFlag(command, name) {
  if (HARMLESS.has(name)) return true;
  if (!FLAGS.has(name)) return false;
  if (name === 'get') command.get = true;
  else if (name === 'head') command.method ??= 'HEAD';
  else if (name === 'insecure') command.notes.push('-k (certificates are always checked)');
  else if (name.startsWith('location')) {
    command.follow = true;
    if (name === 'location-trusted') command.notes.push('--location-trusted (credentials go only to the same host)');
  }
  else if (name !== 'basic') command.notes.push(`--${name}`);
  return true;
}

function addHeader(command, line) {
  const colon = line.indexOf(':', 1); // from 1, because HTTP/2 names such as ":path" start with one
  if (colon > 0) command.headers.push([line.slice(0, colon).trim(), line.slice(colon + 1).trim()]);
  else if (line.endsWith(';')) command.headers.push([line.slice(0, -1).trim(), '']);
}

function addFormField(command, text, special) {
  const equals = text.indexOf('=');
  const name = text.slice(0, equals);
  const value = text.slice(equals + 1);
  if (special && /^[@<]/.test(value)) command.notes.push(`the file in form field ${name}`);
  else command.form.push(row(name, special ? value.replace(/;type=[^;]*$/, '').replace(/^"(.*)"$/, '$1') : value));
}

/** --data-urlencode takes "value", "=value" or "name=value", and encodes only the value. */
function encodeData(text) {
  const equals = text.indexOf('=');
  if (equals < 0) return encodeURIComponent(text);
  return (equals === 0 ? '' : text.slice(0, equals + 1)) + encodeURIComponent(text.slice(equals + 1));
}

// --- building the request

// The HTTP client sets these itself, or they only make sense for the original connection.
const MANAGED_HEADERS = new Set(['host', 'content-length', 'connection', 'upgrade', 'expect', 'accept-encoding', 'transfer-encoding']);

/**
 * @param command { url, method, headers: [name, value][], data: string[] }, and optionally get, json, form (rows), user
 *   and notes. Returns { definition, notes }.
 */
export function toRequest({ get = false, json = false, form = [], user = null, notes = [], follow = false, maxTime = null, cookies = false, ...rest }) {
  const command = { get, json, form, user, notes, ...rest };
  let headers = command.headers.filter(([name]) => !name.startsWith(':') && !MANAGED_HEADERS.has(name.toLowerCase()));
  const header = (name) => headers.find(([key]) => key.toLowerCase() === name)?.[1];
  const without = (name) => headers.filter(([key]) => key.toLowerCase() !== name);

  let { url } = command;
  let data = command.data.length > 0 ? command.data.join(command.json ? '' : '&') : null;
  if (command.get && data !== null) {
    url += (url.includes('?') ? '&' : '?') + data;
    data = null;
  }

  const sendsBody = data !== null || command.form.length > 0;
  let method = command.method ?? (sendsBody ? 'POST' : 'GET');
  if (!METHODS.includes(method)) {
    notes.push(`the method ${method}`);
    method = sendsBody ? 'POST' : 'GET';
  }

  const auth = readAuth(command.user, header('authorization'));
  if (auth) headers = without('authorization');

  const body = readBody(command, data, header('content-type'));
  const automatic = AUTO_CONTENT_TYPES[body.type];
  const typed = header('content-type')?.toLowerCase();
  if (automatic && (typed === automatic || body.type === 'MULTIPART')) headers = without('content-type');

  const { base, params } = splitQuery(url);
  return {
    definition: {
      method,
      url: base,
      params,
      headers: headers.map(([name, value]) => row(name, value)),
      auth: { ...BLANK_DEFINITION.auth, ...auth },
      body: { ...BLANK_DEFINITION.body, ...body },
      checks: [],
      options: { followRedirects: follow, timeoutSeconds: maxTime, keepCookies: cookies },
    },
    notes,
  };
}

/** Moves credentials to the Authentication tab, where they are saved encrypted. */
function readAuth(user, authorization) {
  if (user !== null) {
    const colon = user.indexOf(':');
    return {
      type: 'BASIC',
      username: colon < 0 ? user : user.slice(0, colon),
      password: colon < 0 ? '' : user.slice(colon + 1),
    };
  }
  const bearer = /^bearer\s+(.+)$/i.exec(authorization ?? '');
  if (bearer) return { type: 'BEARER', token: bearer[1] };
  const basic = /^basic\s+([A-Za-z0-9+/=]+)$/i.exec(authorization ?? '');
  if (basic) {
    try {
      const bytes = Uint8Array.from(atob(basic[1]), (char) => char.charCodeAt(0));
      const pair = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      if (pair.includes(':')) return readAuth(pair, null);
    } catch {
      // Not really Base64 text, so it stays an ordinary header.
    }
  }
  return null;
}

function readBody(command, data, contentType) {
  if (command.form.length > 0) return { type: 'MULTIPART', fields: command.form };
  if (data === null) return {};
  const type = contentType?.toLowerCase() ?? '';
  // curl would label untyped JSON as a form, which is never what its author meant.
  const looksLikeJson = !contentType && /^\s*[{[]/.test(data);
  if (command.json || /[/+]json\b/.test(type) || looksLikeJson) return { type: 'JSON', text: data };
  if (!contentType || type.startsWith(AUTO_CONTENT_TYPES.FORM_URLENCODED)) {
    const fields = decodePairs(data, true);
    if (fields) return { type: 'FORM_URLENCODED', fields };
  }
  return { type: 'TEXT', text: data };
}

/** Shows the query string as parameters, unless taking it apart would change what is sent. */
function splitQuery(url) {
  const question = url.indexOf('?');
  if (question < 0) return { base: url, params: [] };
  const params = decodePairs(url.slice(question + 1).replace(/#.*$/s, ''), false);
  return params ? { base: url.slice(0, question), params } : { base: url, params: [] };
}

/** Returns rows, or null if the text is not plain name=value pairs. */
function decodePairs(text, plusIsSpace) {
  if (text === '') return [];
  if (!plusIsSpace && text.includes('+')) return null;
  const pairs = text.split('&');
  if (!pairs.every((pair) => pair.indexOf('=') > 0)) return null;
  try {
    const decode = (part) => decodeURIComponent(plusIsSpace ? part.replaceAll('+', ' ') : part);
    return pairs.map((pair) => {
      const equals = pair.indexOf('=');
      return row(decode(pair.slice(0, equals)), decode(pair.slice(equals + 1)));
    });
  } catch {
    return null;
  }
}

function row(name, value) {
  return { name, value, enabled: true };
}
