import { describe, expect, it } from 'vitest';
import { answerOf, pathOf, routesFrom } from './mockFrom';

describe('pathOf', () => {
  it.each([
    ['https://api.example.com/v1/orders?page=1', '/v1/orders'],
    ['{{baseUrl}}/v1/orders/{{orderId}}', '/v1/orders/:orderId'],
    ['api.example.com/users#top', '/users'],
    ['http://localhost:8080', '/'],
    ['', '/'],
    ['/plain/path', '/plain/path'],
  ])('%s', (url, path) => expect(pathOf(url)).toBe(path));
});

describe('routesFrom', () => {
  it('makes one route a method and path, answering as the last call was answered', () => {
    const routes = routesFrom([
      { method: 'GET', url: 'https://x.test/a?x=1', response: { status: 200, contentType: 'application/json', body: '[1]', headers: [] } },
      { method: 'GET', url: 'https://x.test/a?x=2', response: { status: 200, contentType: 'application/json', body: '[2]', headers: [] } },
      { method: 'POST', url: 'https://x.test/a', response: null },
      { method: 'BREW', url: 'https://x.test/pot', response: { status: 418, body: 'tea', headers: [{ name: 'content-type', value: 'text/plain' }] } },
    ]);
    expect(routes.map(({ method, path, response }) => [method, path, response.status, response.body])).toEqual([
      ['GET', '/a', 200, '[2]'],
      ['POST', '/a', 200, ''],
      ['ANY', '/pot', 418, 'tea'],
    ]);
    expect(routes[2].response.headers).toEqual([{ name: 'Content-Type', value: 'text/plain' }]);
  });

  it('keeps no header but the content type', () => {
    const answer = answerOf({ status: 999, body: 'x', headers: [{ name: 'Set-Cookie', value: 'a=b' }] });
    expect(answer).toEqual({ status: 200, headers: [], body: 'x', delayMs: 0 });
  });
});
