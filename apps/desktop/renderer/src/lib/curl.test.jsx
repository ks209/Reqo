import { describe, expect, it } from 'vitest';
import { BLANK_DEFINITION } from '@/features/requests/definition';
import { generateCurl, SHELLS } from './curl-generate';
import { isCurl, parseCurl } from './curl-parse';
import { createResolver } from './variables';

const on = (name, value) => ({ name, value, enabled: true });
const define = (changes) => ({ ...BLANK_DEFINITION, ...changes });
const auth = (changes) => ({ ...BLANK_DEFINITION.auth, ...changes });
const body = (changes) => ({ ...BLANK_DEFINITION.body, ...changes });
const parsed = (text) => parseCurl(text).definition;

describe('isCurl', () => {
  it('tells commands from addresses', () => {
    expect(['curl http://x', '  curl.exe -s x', '$ curl x', 'curl \\\n x'].every(isCurl)).toBe(true);
    expect(['https://x/curl ', 'curl', 'curling.test/a b'].some(isCurl)).toBe(false);
  });
});

describe('parseCurl', () => {
  it('reads a simple address', () => {
    expect(parsed('curl https://x.test/a')).toEqual(define({ url: 'https://x.test/a' }));
  });

  it('reads a command copied from Chrome as Bash', () => {
    const { definition, notes } = parseCurl(`curl 'https://x.test/orders?page=2&q=a%20b' \\
  -X 'PUT' \\
  -H 'accept: */*' \\
  -H 'Accept-Encoding: gzip' \\
  -H 'authorization: Bearer abc.def' \\
  -H 'content-type: application/json' \\
  -b 'sid=1; t=2' \\
  --data-raw $'{"note":"it\\'s \\u00e9\\\\n"}' \\
  --compressed`);
    expect(definition).toEqual(
      define({
        method: 'PUT',
        url: 'https://x.test/orders',
        params: [on('page', '2'), on('q', 'a b')],
        headers: [on('accept', '*/*'), on('Cookie', 'sid=1; t=2')],
        auth: auth({ type: 'BEARER', token: 'abc.def' }),
        body: body({ type: 'JSON', text: '{"note":"it\'s é\\n"}' }),
      }),
    );
    expect(notes).toEqual([]);
  });

  it('reads a command copied from Chrome for Command Prompt', () => {
    const definition = parsed(
      'curl ^"https://x.test/a?x=1^&y=2^" ^\r\n  -H ^"content-type: application/json^" ^\r\n  --data-raw ^"^{^\\^"a^\\^":^\\^"50^%^\\^"^}^"',
    );
    expect(definition.params).toEqual([on('x', '1'), on('y', '2')]);
    expect(definition.body).toEqual(body({ type: 'JSON', text: '{"a":"50%"}' }));
  });

  it('reads PowerShell line breaks and double quotes', () => {
    const definition = parsed('curl.exe -X DELETE `\n  "http://x.test/a b" `\n  -H "X-A: say \\"hi\\""');
    expect(definition).toMatchObject({ method: 'DELETE', url: 'http://x.test/a b', headers: [on('X-A', 'say "hi"')] });
  });

  it('reads joined and unusual options', () => {
    expect(parsed('curl -sSLXPATCH http://x.test').method).toBe('PATCH');
    expect(parsed('curl -I http://x.test').method).toBe('HEAD');
    expect(parsed('curl --request=POST --url=http://x.test')).toMatchObject({ method: 'POST', url: 'http://x.test' });
    expect(parsed('curl -o out.json -m 5 http://x.test').url).toBe('http://x.test');
    expect(parsed('curl http://x.test/?a=1&b=2 | jq .').params).toHaveLength(2);
  });

  it('reads form bodies', () => {
    expect(parsed('curl http://x.test -d a=1 -d "b=x+y%26"')).toMatchObject({
      method: 'POST',
      body: { type: 'FORM_URLENCODED', fields: [on('a', '1'), on('b', 'x y&')] },
    });
    expect(parsed("curl http://x.test --data-urlencode 'q=a b&c'").body.fields).toEqual([on('q', 'a b&c')]);
    expect(parsed("curl http://x.test -F 'a=1' -F 'note=hello world'").body).toMatchObject({
      type: 'MULTIPART',
      fields: [on('a', '1'), on('note', 'hello world')],
    });
    expect(parsed("curl -G http://x.test -d a=1 -d 'b=2'")).toMatchObject({ method: 'GET', params: [on('a', '1'), on('b', '2')] });
  });

  it('guesses JSON when no type is given, and keeps other text', () => {
    expect(parsed(`curl http://x.test -d '{"a":1}'`).body.type).toBe('JSON');
    expect(parsed(`curl http://x.test -H 'Content-Type: application/xml' -d '<a/>'`)).toMatchObject({
      headers: [on('Content-Type', 'application/xml')],
      body: { type: 'TEXT', text: '<a/>' },
    });
  });

  it('moves basic credentials to authentication', () => {
    const expected = auth({ type: 'BASIC', username: 'me', password: 'p:w' });
    expect(parsed('curl -u me:p:w http://x.test').auth).toEqual(expected);
    expect(parsed(`curl http://x.test -H 'Authorization: Basic ${btoa('me:p:w')}'`)).toMatchObject({ auth: expected, headers: [] });
  });

  it('leaves a query string alone when splitting would change it', () => {
    expect(parsed("curl 'http://x.test/?q=a+b'")).toMatchObject({ url: 'http://x.test/?q=a+b', params: [] });
    expect(parsed("curl 'http://x.test/?flag&a=1'").url).toBe('http://x.test/?flag&a=1');
  });

  it('names what it cannot carry over', () => {
    expect(parseCurl('curl -L -k --cert me.pem -F file=@a.png -d @body.json http://x.test').notes).toEqual([
      '-k (certificates are always checked)',
      '--cert',
      'the file in form field file',
      'the body from the file body.json',
    ]);
  });

  it('follows redirects and keeps a time limit, as curl does', () => {
    expect(parsed('curl -sL --max-time 2.5 http://x.test').options).toEqual({ followRedirects: true, timeoutSeconds: 3, keepCookies: false });
    expect(parsed('curl -c jar.txt http://x.test').options.keepCookies).toBe(true);
    expect(parseCurl('curl -m 9999 http://x.test').notes).toEqual(['--max-time 9999']);
  });

  it('explains unusable commands', () => {
    expect(() => parseCurl("curl 'http://x.test")).toThrow('quote is not closed');
    expect(() => parseCurl('curl -X POST')).toThrow('no URL');
    expect(() => parseCurl('wget x')).toThrow('does not start');
  });
});

describe('generateCurl', () => {
  it('writes the shortest command that works', () => {
    expect(generateCurl(define({ url: 'x.test/a' }))).toBe('curl http://x.test/a');
    expect(generateCurl(define({ method: 'HEAD', url: 'http://x.test' }))).toBe('curl -I http://x.test');
  });

  it('leaves variables readable, or fills them in', () => {
    const definition = define({
      url: '{{baseUrl}}/orders',
      params: [on('id', '{{orderId}} b'), { ...on('off', '1'), enabled: false }],
      auth: auth({ type: 'BEARER', token: '{{token}}' }),
    });
    expect(generateCurl(definition)).toBe(
      "curl '{{baseUrl}}/orders?id={{orderId}}%20b' \\\n  -H 'Authorization: Bearer {{token}}'",
    );
    const resolve = createResolver([
      { name: 'host', value: 'x.test' },
      { name: 'baseUrl', value: 'http://{{host}}' },
      { name: 'orderId', value: '7' },
      { name: 'token', value: null },
    ]);
    expect(generateCurl(definition, 'bash', resolve)).toBe(
      "curl 'http://x.test/orders?id=7%20b' \\\n  -H 'Authorization: Bearer {{token}}'",
    );
  });

  const REQUESTS = {
    json: define({
      method: 'PUT',
      url: 'https://x.test/a',
      params: [on('q', 'a&b "c" 100%')],
      headers: [on('X-Note', `it's "quoted" $HOME %PATH% ^ !`)],
      auth: auth({ type: 'BEARER', token: 'abc' }),
      body: body({ type: 'JSON', text: '{\n  "path": "C:\\\\dir\\\\",\n  "q": "say \\"hi\\" & <go>"\n}' }),
    }),
    form: define({
      method: 'POST',
      url: 'https://x.test/a',
      auth: auth({ type: 'BASIC', username: 'me', password: "p'w" }),
      body: body({ type: 'FORM_URLENCODED', fields: [on('a', '1 & 2'), on('b', 'é')] }),
    }),
    multipart: define({
      method: 'POST',
      url: 'https://x.test/a',
      body: body({ type: 'MULTIPART', fields: [on('a', '@not a file'), on('b', 'x=y')] }),
    }),
    get: define({ method: 'GET', url: 'https://x.test/a', body: body({ type: 'TEXT', text: 'odd' }), headers: [on('Content-Type', 'text/csv')] }),
    redirects: define({ method: 'GET', url: 'https://x.test/a', options: { followRedirects: true, timeoutSeconds: 12, keepCookies: false } }),
  };

  describe.each(SHELLS.map(([shell]) => shell))('for %s', (shell) => {
    it.each(Object.entries(REQUESTS))('can be read back unchanged: %s', (_name, definition) => {
      expect(parsed(generateCurl(definition, shell))).toEqual(definition);
    });
  });
});
