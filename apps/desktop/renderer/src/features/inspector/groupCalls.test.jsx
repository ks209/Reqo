import { describe, expect, it } from 'vitest';
import { endpointOf, groupCalls } from './groupCalls';

describe('grouping calls', () => {
  it('treats numbers, UUIDs and long random parts as one item', () => {
    expect(endpointOf('https://a.test/v1/orders/123/items/9f1c2e44-1b2a-4c3d-9e8f-0a1b2c3d4e5f?x=1')).toEqual({
      host: 'a.test',
      pattern: '/v1/orders/{id}/items/{id}',
    });
    expect(endpointOf('https://a.test/users/me/a1b2c3d4e5f60718').pattern).toBe('/users/me/{id}');
    expect(endpointOf('https://a.test/v2/orders').pattern).toBe('/v2/orders');
    expect(endpointOf('https://a.test/caf%E9/12').pattern).toBe('/caf%E9/{id}');
    expect(endpointOf('not a url?x').pattern).toBe('not a url');
  });

  it('counts failures and the average time of each endpoint', () => {
    const calls = [
      { id: 1, method: 'GET', url: 'https://a.test/items/1', status: 200, durationMs: 10 },
      { id: 2, method: 'GET', url: 'https://a.test/items/2', status: 500, durationMs: 30 },
      { id: 3, method: 'POST', url: 'https://a.test/items/2', status: null, durationMs: 5 },
    ];
    const [host] = groupCalls(calls);
    expect(host.count).toBe(3);
    expect(host.endpoints.map(({ method, pattern, failed, averageMs }) => [method, pattern, failed, averageMs])).toEqual([
      ['GET', '/items/{id}', 1, 20],
      ['POST', '/items/{id}', 1, 5],
    ]);
  });
});
