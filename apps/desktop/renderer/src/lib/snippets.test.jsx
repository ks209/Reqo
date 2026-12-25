import { describe, expect, it } from 'vitest';
import { BLANK_DEFINITION } from '@/features/requests/definition';
import { assemble, generateSnippet, LANGUAGES } from './snippets';

const on = (name, value) => ({ name, value, enabled: true });
const define = (changes) => ({ ...BLANK_DEFINITION, ...changes });

const JSON_POST = define({
  method: 'POST',
  url: '{{base}}/orders',
  params: [on('dry run', 'a&b')],
  headers: [on('X-Note', 'it\'s "here" $HOME')],
  auth: { ...BLANK_DEFINITION.auth, type: 'BEARER', token: '{{token}}' },
  body: { ...BLANK_DEFINITION.body, type: 'JSON', text: '{"item":"tea"}' },
});
const resolve = (text) => text.replace('{{base}}', 'https://x.test').replace('{{token}}', 't0k');

describe('code snippets', () => {
  it('writes GraphQL as JSON, files by their path and OAuth 2.0 as the token Reqo gets', () => {
    const graphql = define({
      method: 'POST',
      url: 'x.test/graphql',
      auth: { ...BLANK_DEFINITION.auth, type: 'OAUTH2' },
      body: { ...BLANK_DEFINITION.body, type: 'GRAPHQL', text: 'query { me }', variables: '{"id": 1}' },
    });
    expect(assemble(graphql).body.text).toBe('{"query":"query { me }","variables":{"id":1}}');
    expect(assemble(graphql).headers).toContainEqual({ name: 'Authorization', value: 'Bearer <access token>' });

    const upload = define({
      method: 'POST',
      url: 'x.test/up',
      body: { ...BLANK_DEFINITION.body, type: 'MULTIPART', fields: [on('title', 'Cat'), { ...on('photo', '/pics/cat.png'), file: true }] },
    });
    expect(generateSnippet(upload, 'bash')).toContain('-F photo=@/pics/cat.png');
    expect(generateSnippet(upload, 'httpie')).toContain('photo@/pics/cat.png');
    expect(generateSnippet(upload, 'python')).toContain('"photo": ("cat.png", open("/pics/cat.png", "rb"))');
    expect(generateSnippet(upload, 'fetch')).toContain('form.append("photo", await openAsBlob("/pics/cat.png"), "cat.png");');
    expect(generateSnippet(upload, 'java')).toContain('HttpRequest.BodyPublishers.ofFile(Path.of("/pics/cat.png"))');
    expect(generateSnippet(upload, 'okhttp')).toContain('.addFormDataPart("photo", "cat.png", File("/pics/cat.png").asRequestBody())');
  });

  it('puts the auth, the query and the automatic content type on the wire like the backend', () => {
    expect(assemble(JSON_POST, resolve)).toEqual({
      method: 'POST',
      url: 'https://x.test/orders?dry%20run=a%26b',
      headers: [
        { name: 'X-Note', value: 'it\'s "here" $HOME' },
        { name: 'Authorization', value: 'Bearer t0k' },
        { name: 'Content-Type', value: 'application/json' },
      ],
      body: { kind: 'text', text: '{"item":"tea"}' },
    });
    const basic = define({ url: 'x.test', auth: { ...BLANK_DEFINITION.auth, type: 'BASIC', username: 'me', password: 'pé' } });
    expect(assemble(basic).headers).toEqual([{ name: 'Authorization', value: `Basic ${Buffer.from('me:pé').toString('base64')}` }]);
    expect(assemble(basic).url).toBe('http://x.test');
  });

  it('writes every language, keeping variables unless asked to fill them in', () => {
    // Command Prompt escapes the braces with carets.
    for (const [language] of LANGUAGES.filter(([id]) => id !== 'cmd')) {
      expect(generateSnippet(JSON_POST, language)).toContain('{{token}}');
      expect(generateSnippet(JSON_POST, language, resolve)).toContain('t0k');
    }
  });

  it('writes a Retrofit interface method and the call to it', () => {
    expect(generateSnippet(JSON_POST, 'retrofit', resolve)).toBe(
      [
        'interface Api {',
        '    @POST("orders?dry%20run=a%26b")',
        '    @Headers("X-Note: it\'s \\"here\\" \\$HOME", "Authorization: Bearer t0k")',
        '    suspend fun call(@Body body: RequestBody): Response<ResponseBody>',
        '}',
        '',
        'val api = Retrofit.Builder().baseUrl("https://x.test/").build().create(Api::class.java)',
        'val response = api.call("{\\"item\\":\\"tea\\"}".toRequestBody("application/json".toMediaType()))',
        'println("${response.code()} ${response.body()?.string()}")',
      ].join('\n'),
    );
    // Without a full address, or with a DELETE body, it says what Retrofit needs.
    const withVariables = generateSnippet(define({ method: 'DELETE', url: '{{base}}/a', body: { ...BLANK_DEFINITION.body, type: 'TEXT', text: 'x' } }), 'retrofit');
    expect(withVariables).toContain('@HTTP(method = "DELETE", hasBody = true)');
    expect(withVariables).toContain('suspend fun call(@Url url: String, @Body body: RequestBody)');
    expect(withVariables).toContain('api.call("{{base}}/a", "x".toRequestBody(');
    expect(generateSnippet(define({ url: 'https://x.test' }), 'retrofit')).toContain('    @GET("")\n    suspend fun call(): Response<ResponseBody>');
  });

  it('escapes text for each language', () => {
    expect(generateSnippet(JSON_POST, 'fetch', resolve)).toContain('"X-Note": "it\'s \\"here\\" $HOME"');
    expect(generateSnippet(JSON_POST, 'okhttp', resolve)).toContain('"it\'s \\"here\\" \\$HOME"');
    expect(generateSnippet(JSON_POST, 'python', resolve)).toContain('data="{\\"item\\":\\"tea\\"}".encode("utf-8")');
    expect(generateSnippet(JSON_POST, 'java', resolve)).toContain('.method("POST", HttpRequest.BodyPublishers.ofString("{\\"item\\":\\"tea\\"}"))');
    expect(generateSnippet(JSON_POST, 'httpie', resolve)).toBe(
      "printf '%s' '{\"item\":\"tea\"}' | http POST 'https://x.test/orders?dry%20run=a%26b' 'X-Note:it'\\''s \"here\" $HOME' " +
        "'Authorization:Bearer t0k' Content-Type:application/json",
    );
  });

  it('sends forms as forms', () => {
    const form = define({ method: 'POST', url: 'https://x.test', body: { ...BLANK_DEFINITION.body, type: 'MULTIPART', fields: [on('a', '1')] } });
    expect(generateSnippet(form, 'okhttp')).toContain('.addFormDataPart("a", "1")');
    expect(generateSnippet(form, 'python')).toContain('files={"a": (None, "1")}');
    expect(generateSnippet(form, 'fetch')).toContain('form.append("a", "1");');
    expect(generateSnippet(form, 'httpie')).toBe('http --multipart POST https://x.test a=1');
  });
});
