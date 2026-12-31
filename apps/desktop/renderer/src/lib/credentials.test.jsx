import { describe, expect, it } from 'vitest';
import { redactText, redactUrl } from './credentials';

describe('leaving out credentials', () => {
  it('cleans addresses', () => {
    const url = redactUrl('https://me:pw@a.test/x?page=2&api_key=abc&access%5Ftoken=def#id_token=ghi');
    expect(url).not.toMatch(/pw|abc|def|ghi/);
    expect(url).toContain('a.test/x?page=2&api_key=');
  });

  it('cleans JSON without touching the rest', () => {
    const text = '{"id":12345678901234567890, "user":{"password":"p\\"w1","hasToken":true},"tokens":["t1",{"a":"t2"}],"n":1,"apiKey":987}';
    expect(redactText(text)).toBe(
      '{"id":12345678901234567890, "user":{"password":"(left out)","hasToken":true},"tokens":"(left out)","n":1,"apiKey":"(left out)"}',
    );
  });

  it('cleans JSON that was cut short, forms, multipart, XML and tokens in text', () => {
    expect(redactText('{"a":1,"refresh_token":"abcde')).toBe('{"a":1,"refresh_token":"(left out)"');
    expect(redactText('user=ann&password=pw%201&x=1', 'application/x-www-form-urlencoded')).toMatch(/^user=ann&password=[^p]*&x=1$/);
    const part = (name, value) => `--b\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`;
    const multipart = redactText(`${part('user', 'ann')}${part('password', 'pw1')}--b--`);
    expect(multipart).toContain('ann');
    expect(multipart).not.toContain('pw1');
    expect(redactText('<a><user>ann</user><ns:Password>pw1</ns:Password></a>')).toBe('<a><user>ann</user><ns:Password>(left out)</ns:Password></a>');
    expect(redactText('sent Bearer abcdefgh12 and eyJhbGci.eyJzdWIi.c2ln')).toBe('sent Bearer (left out) and (left out)');
    expect(redactText('plain text')).toBe('plain text');
  });
});
