import { createServer } from 'node:http';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { localFetch } from '../local-fetch.js';

let server;
let url;
beforeEach(async () => {
  server = createServer(async (request, response) => {
    if (request.url === '/never') return;
    let body = '';
    for await (const chunk of request) body += chunk;
    response.writeHead(request.url === '/bad' ? 400 : 200);
    response.end(JSON.stringify({ method: request.method, body, header: request.headers['x-a'] }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

it('sends and reads like fetch', async () => {
  const response = await localFetch(`${url}/x`, { method: 'POST', headers: { 'X-A': '1' }, body: 'é' });
  expect(response.ok).toBe(true);
  expect(await response.json()).toEqual({ method: 'POST', body: 'é', header: '1' });
  expect(await localFetch(`${url}/bad`)).toMatchObject({ ok: false, status: 400 });
});

it('gives up when its signal says so', async () => {
  await expect(localFetch(`${url}/never`, { signal: AbortSignal.timeout(50) })).rejects.toMatchObject({ name: 'TimeoutError' });
});
