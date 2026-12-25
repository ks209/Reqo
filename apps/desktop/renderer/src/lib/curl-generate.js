import { AUTO_CONTENT_TYPES } from '@/features/requests/definition';
import { graphqlBody } from './graphql';
import { REFERENCE } from './variables';

export const SHELLS = [
  ['bash', 'Bash'],
  ['cmd', 'Command Prompt'],
  ['powershell', 'PowerShell 7'],
];

const STYLES = {
  bash: { command: 'curl', quote: quoteBash, newLine: ' \\\n  ' },
  cmd: { command: 'curl', quote: quoteCmd, newLine: ' ^\n  ' },
  powershell: { command: 'curl.exe', quote: quotePowerShell, newLine: ' `\n  ' },
};

/**
 * Writes the cURL command that sends the same request as Reqo does (see RequestAssembler in the backend).
 *
 * @param shell   "bash", "cmd" or "powershell"
 * @param resolve replaces variables in a text. By default they are left as {{name}}.
 */
export function generateCurl(definition, shell = 'bash', resolve = (text) => text) {
  const { command, quote, newLine } = STYLES[shell];
  const { method, auth, body } = definition;
  const active = (rows) =>
    rows
      .filter(({ enabled, name }) => enabled && name.trim())
      .map(({ name, value, file }) => ({ name: resolve(name), value: resolve(value), file: Boolean(file) }));

  const params = active(definition.params);
  let headers = active(definition.headers);
  const setHeader = (name, value) => {
    headers = headers.filter((header) => header.name.trim().toLowerCase() !== name.toLowerCase());
    headers.push({ name, value });
  };
  const options = [];

  const credential = (value) => resolve(value ?? '');
  if (auth.type === 'BEARER') setHeader('Authorization', `Bearer ${credential(auth.token)}`);
  if (auth.type === 'OAUTH2') setHeader('Authorization', 'Bearer <access token>');
  if (auth.type === 'BASIC') {
    headers = headers.filter((header) => header.name.trim().toLowerCase() !== 'authorization');
    options.push(['-u', `${resolve(auth.username)}:${credential(auth.password)}`]);
  }
  if (auth.type === 'API_KEY' && auth.keyName.trim()) {
    const key = { name: resolve(auth.keyName).trim(), value: credential(auth.keyValue) };
    if (auth.keyIn === 'QUERY') params.push(key);
    else setHeader(key.name, key.value);
  }

  const data = [];
  if (body.type === 'JSON' || body.type === 'TEXT') data.push(['--data-raw', resolve(body.text)]);
  if (body.type === 'GRAPHQL') data.push(['--data-raw', graphqlBody(resolve(body.text), resolve(body.variables ?? ''))]);
  if (body.type === 'FORM_URLENCODED') {
    const text = active(body.fields).map(pair).join('&');
    data.push(['--data-raw', text]);
  }
  if (body.type === 'MULTIPART') {
    headers = headers.filter((header) => header.name.trim().toLowerCase() !== 'content-type');
    active(body.fields).forEach(({ name, value, file }) =>
      data.push(file ? ['-F', `${name}=@${value}`] : ['--form-string', `${name}=${value}`]),
    );
  }
  const automatic = AUTO_CONTENT_TYPES[body.type];
  const hasType = headers.some((header) => header.name.trim().toLowerCase() === 'content-type');
  // curl labels --data as a form by itself.
  if (automatic && !hasType && body.type !== 'FORM_URLENCODED' && body.type !== 'MULTIPART') {
    headers.push({ name: 'Content-Type', value: automatic });
  }

  // "Name;" is how curl sends a header with an empty value.
  headers.forEach(({ name, value }) => options.push(['-H', value === '' ? `${name.trim()};` : `${name.trim()}: ${value}`]));

  const implied = data.length > 0 ? 'POST' : 'GET';
  const first = [command];
  if (method === 'HEAD' && data.length === 0) first.push('-I');
  else if (method !== implied) first.push('-X', method);
  if (definition.options?.followRedirects) first.push('-L');
  first.push(quote(buildUrl(resolve(definition.url), params)));
  if (definition.options?.timeoutSeconds) options.push(['--max-time', String(definition.options.timeoutSeconds)]);

  return [first.join(' '), ...[...options, ...data].map(([name, value]) => `${name} ${quote(value)}`)].join(newLine);
}

function buildUrl(typed, params) {
  let url = typed.trim().replace(/#.*$/s, '');
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !url.startsWith('{{')) url = `http://${url}`;
  // curl gives these a special meaning, and spaces would end the URL.
  url = url.split(/(\{\{[^{}]*\}\})/).map((part, i) => (i % 2 ? part : part.replace(/[\s"<>\\^`{|}[\]]/g, encodeUrlCharacter))).join('');
  if (params.length === 0) return url;
  return url + (url.includes('?') ? '&' : '?') + params.map(pair).join('&');
}

// Brackets are legal around an IPv6 address, where nothing else in a host needs escaping.
function encodeUrlCharacter(char, offset, whole) {
  if ((char === '[' || char === ']') && /^(?:[a-z]+:)?\/\/\[?[^/?]*$/i.test(whole.slice(0, offset))) return char;
  return encodeURIComponent(char);
}

const pair = ({ name, value }) => `${encode(name)}=${encode(value)}`;

/** Percent-encodes text like the backend, but leaves {{variables}} readable. */
function encode(text) {
  let result = '';
  let last = 0;
  for (const match of text.matchAll(REFERENCE)) {
    result += encodeURIComponent(text.slice(last, match.index)) + match[0];
    last = match.index + match[0].length;
  }
  return result + encodeURIComponent(text.slice(last));
}

const PLAIN = /^[\w@+=:,./-]+$/;

function quoteBash(text) {
  return PLAIN.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}

function quotePowerShell(text) {
  return /^[\w+=:./-]+$/.test(text) ? text : `'${text.replaceAll("'", "''")}'`;
}

/**
 * Two layers: curl.exe splits its command line by the C runtime's rules, where backslashes matter only before
 * a quote. Around that, carets stop Command Prompt from acting on special characters.
 */
function quoteCmd(text) {
  if (PLAIN.test(text)) return text;
  const argument = text.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1');
  return `^"${argument.replace(/[^\w\s\-:=+~'/.,?;*`]/g, '^$&').replace(/\r?\n/g, '^\n\n')}^"`;
}
