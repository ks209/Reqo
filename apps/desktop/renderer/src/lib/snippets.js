import { AUTO_CONTENT_TYPES } from '@/features/requests/definition';
import { generateCurl } from './curl-generate';
import { graphqlBody } from './graphql';

/** The languages a request can be copied as. cURL comes in one flavour for each shell. */
export const LANGUAGES = [
  ['bash', 'cURL (Bash)'],
  ['cmd', 'cURL (Command Prompt)'],
  ['powershell', 'cURL (PowerShell 7)'],
  ['httpie', 'HTTPie'],
  ['fetch', 'JavaScript fetch'],
  ['python', 'Python requests'],
  ['java', 'Java HttpClient'],
  ['okhttp', 'Kotlin OkHttp'],
  ['retrofit', 'Kotlin Retrofit'],
];

/**
 * Writes code that sends the same request as Reqo does (see RequestAssembler in the backend).
 *
 * @param language one of LANGUAGES
 * @param resolve  replaces variables in a text. By default they are left as {{name}}.
 */
export function generateSnippet(definition, language, resolve = (text) => text) {
  if (language === 'bash' || language === 'cmd' || language === 'powershell') {
    return generateCurl(definition, language, resolve);
  }
  const request = assemble(definition, resolve);
  return WRITERS[language](request);
}

/** The parts that go on the wire: { method, url, headers: [{ name, value }], body }, where body is null or
 * { kind: "text", text } or { kind: "form" | "multipart", fields: [{ name, value }] }. */
export function assemble(definition, resolve = (text) => text) {
  const { method, auth, body } = definition;
  const active = (rows) =>
    rows
      .filter(({ enabled, name }) => enabled && name.trim())
      .map(({ name, value, file }) => ({ name: resolve(name).trim(), value: resolve(value), ...(file ? { file: true } : {}) }));
  const params = active(definition.params);
  let headers = active(definition.headers);
  const setHeader = (name, value) => {
    headers = headers.filter((header) => header.name.toLowerCase() !== name.toLowerCase());
    headers.push({ name, value });
  };
  const credential = (value) => resolve(value ?? '');
  if (auth.type === 'BEARER') setHeader('Authorization', `Bearer ${credential(auth.token)}`);
  if (auth.type === 'OAUTH2') setHeader('Authorization', OAUTH_PLACEHOLDER);
  if (auth.type === 'BASIC') {
    setHeader('Authorization', `Basic ${base64(`${resolve(auth.username)}:${credential(auth.password)}`)}`);
  }
  if (auth.type === 'API_KEY' && auth.keyName.trim()) {
    const key = { name: resolve(auth.keyName).trim(), value: credential(auth.keyValue) };
    if (auth.keyIn === 'QUERY') params.push(key);
    else setHeader(key.name, key.value);
  }

  let payload = null;
  if (body.type === 'JSON' || body.type === 'TEXT') payload = { kind: 'text', text: resolve(body.text) };
  if (body.type === 'GRAPHQL') payload = { kind: 'text', text: graphqlBody(resolve(body.text), resolve(body.variables ?? '')) };
  if (body.type === 'FORM_URLENCODED') payload = { kind: 'form', fields: active(body.fields) };
  if (body.type === 'MULTIPART') payload = { kind: 'multipart', fields: active(body.fields) };
  const automatic = AUTO_CONTENT_TYPES[body.type];
  const hasType = headers.some(({ name }) => name.toLowerCase() === 'content-type');
  if (body.type === 'MULTIPART') headers = headers.filter(({ name }) => name.toLowerCase() !== 'content-type');
  else if (automatic && !hasType) headers.push({ name: 'Content-Type', value: automatic });

  return { method, url: buildUrl(resolve(definition.url), params), headers, body: payload };
}

/** What Reqo sends for an OAuth 2.0 request: the token it gets first. */
export const OAUTH_PLACEHOLDER = 'Bearer <access token>';

const fileName = (path) => path.split(/[\\/]/).at(-1);

function buildUrl(typed, params) {
  let url = typed.trim().replace(/#.*$/s, '');
  if (url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !url.startsWith('{{')) url = `http://${url}`;
  if (params.length === 0) return url;
  return url + (url.includes('?') ? '&' : '?') + params.map(formPair).join('&');
}

const formPair = ({ name, value }) => `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;

function base64(text) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(text)));
}

/** A string literal in JavaScript, Java and Kotlin (Kotlin also escapes $). JSON's rules fit the first two. */
const js = (text) => JSON.stringify(text);
const kotlin = (text) => JSON.stringify(text).replaceAll('$', '\\$');

function python(text) {
  return JSON.stringify(text);
}

function shellWord(text) {
  return /^[\w@+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", "'\\''")}'`;
}

const formText = (fields) => fields.map(formPair).join('&');

const WRITERS = {
  httpie({ method, url, headers, body }) {
    const parts = ['http'];
    if (body?.kind === 'form') parts.push('--form');
    if (body?.kind === 'multipart') parts.push('--multipart');
    parts.push(method, shellWord(url));
    headers.forEach(({ name, value }) => parts.push(shellWord(`${name}:${value}`)));
    if (body?.kind === 'form' || body?.kind === 'multipart') {
      body.fields.forEach(({ name, value, file }) => parts.push(shellWord(`${name}${file ? '@' : '='}${value}`)));
      return parts.join(' ');
    }
    const command = parts.join(' ');
    return body ? `printf '%s' ${shellWord(body.text)} | ${command}` : command;
  },

  fetch({ method, url, headers, body }) {
    const lines = [`const response = await fetch(${js(url)}, {`, `  method: ${js(method)},`];
    if (headers.length > 0) {
      lines.push('  headers: {', ...headers.map(({ name, value }) => `    ${js(name)}: ${js(value)},`), '  },');
    }
    let before = [];
    if (body?.kind === 'text') lines.push(`  body: ${js(body.text)},`);
    if (body?.kind === 'form') lines.push(`  body: new URLSearchParams(${js(formText(body.fields))}),`);
    if (body?.kind === 'multipart') {
      const files = body.fields.some(({ file }) => file);
      before = [
        ...(files ? ["import { openAsBlob } from 'node:fs';", ''] : []),
        'const form = new FormData();',
        ...body.fields.map(({ name, value, file }) =>
          file ? `form.append(${js(name)}, await openAsBlob(${js(value)}), ${js(fileName(value))});` : `form.append(${js(name)}, ${js(value)});`,
        ),
        '',
      ];
      lines.push('  body: form,');
    }
    return [...before, ...lines, '});', 'console.log(response.status, await response.text());'].join('\n');
  },

  python({ method, url, headers, body }) {
    const args = [python(method), python(url)];
    if (headers.length > 0) {
      args.push(`headers={\n${headers.map(({ name, value }) => `        ${python(name)}: ${python(value)},`).join('\n')}\n    }`);
    }
    if (body?.kind === 'text') args.push(`data=${python(body.text)}.encode("utf-8")`);
    if (body?.kind === 'form') args.push(`data={${body.fields.map(({ name, value }) => `${python(name)}: ${python(value)}`).join(', ')}}`);
    if (body?.kind === 'multipart') {
      const part = ({ name, value, file }) =>
        `${python(name)}: ${file ? `(${python(fileName(value))}, open(${python(value)}, "rb"))` : `(None, ${python(value)})`}`;
      args.push(`files={${body.fields.map(part).join(', ')}}`);
    }
    return ['import requests', '', `response = requests.request(\n    ${args.join(',\n    ')},\n)`, 'print(response.status_code, response.text)'].join('\n');
  },

  java({ method, url, headers, body }) {
    let publisher = 'HttpRequest.BodyPublishers.noBody()';
    const extra = [...headers];
    if (body?.kind === 'text') publisher = `HttpRequest.BodyPublishers.ofString(${js(body.text)})`;
    if (body?.kind === 'form') publisher = `HttpRequest.BodyPublishers.ofString(${js(formText(body.fields))})`;
    if (body?.kind === 'multipart') {
      const boundary = 'ReqoBoundary';
      // Text runs between the files, which are read as they are sent.
      const pieces = [];
      let text = '';
      body.fields.forEach(({ name, value, file }) => {
        text += `--${boundary}\r\nContent-Disposition: form-data; name="${name}"`;
        if (!file) {
          text += `\r\n\r\n${value}\r\n`;
          return;
        }
        text += `; filename="${fileName(value)}"\r\nContent-Type: application/octet-stream\r\n\r\n`;
        pieces.push(`HttpRequest.BodyPublishers.ofString(${js(text)})`, `HttpRequest.BodyPublishers.ofFile(Path.of(${js(value)}))`);
        text = '\r\n';
      });
      pieces.push(`HttpRequest.BodyPublishers.ofString(${js(text + `--${boundary}--\r\n`)})`);
      extra.push({ name: 'Content-Type', value: `multipart/form-data; boundary=${boundary}` });
      publisher = pieces.length === 1 ? pieces[0] : `HttpRequest.BodyPublishers.concat(\n            ${pieces.join(',\n            ')})`;
    }
    return [
      'HttpClient client = HttpClient.newHttpClient();',
      `HttpRequest request = HttpRequest.newBuilder(URI.create(${js(url)}))`,
      ...extra.map(({ name, value }) => `        .header(${js(name)}, ${js(value)})`),
      `        .method(${js(method)}, ${publisher})`,
      '        .build();',
      'HttpResponse<String> response = client.send(request, HttpResponse.BodyHandlers.ofString());',
      'System.out.println(response.statusCode() + " " + response.body());',
    ].join('\n');
  },

  okhttp({ method, url, headers, body }) {
    const lines = ['val client = OkHttpClient()'];
    const built = okhttpBody(body, headers);
    lines.push(...built.lines);
    const requestBody = built.expression ?? (method === 'GET' || method === 'HEAD' ? 'null' : 'ByteArray(0).toRequestBody(null)');
    const rest = headers.filter(({ name }) => name.toLowerCase() !== 'content-type' || body?.kind !== 'text');
    lines.push(
      'val request = Request.Builder()',
      `    .url(${kotlin(url)})`,
      ...rest.map(({ name, value }) => `    .header(${kotlin(name)}, ${kotlin(value)})`),
      `    .method(${kotlin(method)}, ${requestBody})`,
      '    .build()',
      'client.newCall(request).execute().use { response ->',
      '    println("${response.code} ${response.body?.string()}")',
      '}',
    );
    return lines.join('\n');
  },

  /** An interface method for the call, then the code that makes Retrofit and calls it. */
  retrofit({ method, url, headers, body }) {
    const built = okhttpBody(body, headers);
    const fixed = headers.filter(({ name }) => name.toLowerCase() !== 'content-type' || body?.kind !== 'text');
    // A path with braces would read as Retrofit path parameters, so such a URL is passed whole with @Url.
    const parts = /^(https?:\/\/[^/?#]+)\/?([^{}]*)$/.exec(url);
    const bodiless = ['GET', 'HEAD', 'DELETE', 'OPTIONS'];
    const usual = [...bodiless, 'POST', 'PUT', 'PATCH'];
    const hasBody = built.expression !== null || !bodiless.includes(method);
    const path = parts ? kotlin(parts[2]) : null;
    const annotation =
      usual.includes(method) && !(hasBody && bodiless.includes(method))
        ? `@${method}${path ? `(${path})` : ''}`
        : `@HTTP(method = ${kotlin(method)}${path ? `, path = ${path}` : ''}, hasBody = ${hasBody})`;
    const parameters = [...(parts ? [] : ['@Url url: String']), ...(hasBody ? ['@Body body: RequestBody'] : [])];
    const argumentsOfCall = [
      ...(parts ? [] : [kotlin(url)]),
      ...(hasBody ? [built.expression ?? 'ByteArray(0).toRequestBody(null)'] : []),
    ];
    return [
      'interface Api {',
      `    ${annotation}`,
      ...(fixed.length ? [`    @Headers(${fixed.map(({ name, value }) => kotlin(`${name}: ${value}`)).join(', ')})`] : []),
      `    suspend fun call(${parameters.join(', ')}): Response<ResponseBody>`,
      '}',
      '',
      `val api = Retrofit.Builder().baseUrl(${kotlin(parts ? `${parts[1]}/` : 'https://example.com/')}).build().create(Api::class.java)`,
      ...built.lines,
      `val response = api.call(${argumentsOfCall.join(', ')})`,
      'println("${response.code()} ${response.body()?.string()}")',
    ].join('\n');
  },
};

/** The OkHttp request body: the lines that build it, and what to pass, or null when there is none. */
function okhttpBody(body, headers) {
  const type = headers.find(({ name }) => name.toLowerCase() === 'content-type')?.value;
  if (body?.kind === 'text') {
    return { lines: [], expression: `${kotlin(body.text)}.toRequestBody(${type ? `${kotlin(type)}.toMediaType()` : 'null'})` };
  }
  if (body?.kind === 'form') {
    return {
      lines: ['val body = FormBody.Builder()', ...body.fields.map(({ name, value }) => `    .add(${kotlin(name)}, ${kotlin(value)})`), '    .build()'],
      expression: 'body',
    };
  }
  if (body?.kind === 'multipart') {
    return {
      lines: [
        'val body = MultipartBody.Builder().setType(MultipartBody.FORM)',
        ...body.fields.map(({ name, value, file }) =>
          file
            ? `    .addFormDataPart(${kotlin(name)}, ${kotlin(fileName(value))}, File(${kotlin(value)}).asRequestBody())`
            : `    .addFormDataPart(${kotlin(name)}, ${kotlin(value)})`,
        ),
        '    .build()',
      ],
      expression: 'body',
    };
  }
  return { lines: [], expression: null };
}
