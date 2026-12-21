/** What the backend allows in one mock. */
export const MAX_ROUTES = 500;
const MAX_BODY = 1_000_000;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

export const newId = () => crypto.randomUUID();

export function emptyAnswer(status = 200, body = '') {
  return { status, headers: [], body, delayMs: 0 };
}

export function newRoute(method = 'GET', path = '/', response = emptyAnswer(200, '{\n  "ok": true\n}')) {
  return { id: newId(), method, path, response, variants: [] };
}

export function newResource(path = '/items') {
  return { id: newId(), path, idField: 'id', seed: '[\n  { "id": 1, "name": "First" }\n]' };
}

/** A mock to start from: a list of users, and a route that can fail on request. */
export function exampleDefinition() {
  const down = { id: newId(), name: 'Server down' };
  const health = newRoute('GET', '/health', emptyAnswer(200, '{\n  "status": "up",\n  "time": "{{now}}"\n}'));
  health.variants = [{ scenarioId: down.id, response: emptyAnswer(503, '{\n  "status": "down"\n}') }];
  return {
    routes: [health],
    resources: [
      {
        id: newId(),
        path: '/users',
        idField: 'id',
        seed: '[\n  { "id": 1, "name": "Ada", "email": "ada@example.com" },\n  { "id": 2, "name": "Linus", "email": "linus@example.com" }\n]',
      },
    ],
    scenarios: [down],
    cors: false,
  };
}

export const emptyDefinition = () => ({ routes: [], resources: [], scenarios: [], cors: false });

/**
 * The path of a URL for a route, such as /v1/orders/:id for {{baseUrl}}/v1/orders/{{id}}?page=1. Variables after the
 * start become parameters.
 */
export function pathOf(url) {
  let path = String(url ?? '').trim().replace(/[?#].*$/s, '');
  path = path.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, ''); // scheme and host
  path = path.replace(/^\{\{[^}]*\}\}/, ''); // a base URL variable
  path = path.replace(/^[^/{]+(?=\/|$)/, ''); // a host without a scheme
  path = path.replace(/\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g, ':$1').replace(/\s/g, '');
  if (!path.startsWith('/')) path = `/${path}`;
  return path.length > 500 ? path.slice(0, 500) : path;
}

/** The response of a call or a sent request, as a mock answers it. Only the content type of its headers is kept. */
export function answerOf(response) {
  if (!response) return emptyAnswer(200, '');
  const body = response.body ?? '';
  const type = response.contentType ?? response.headers?.find(({ name }) => /^content-type$/i.test(name))?.value;
  const status = response.status >= 100 && response.status <= 599 ? response.status : 200;
  return {
    status,
    headers: type ? [{ name: 'Content-Type', value: type.replace(/[\r\n]/g, ' ') }] : [],
    body: body.length > MAX_BODY ? body.slice(0, MAX_BODY) : body,
    delayMs: 0,
  };
}

/**
 * Routes for calls, oldest first: { method, url, response }. A call made again replaces the earlier answer, so the
 * mock answers as the app was last answered. Placeholders in the answers are left as they are.
 */
export function routesFrom(calls) {
  const routes = new Map();
  for (const call of calls) {
    const method = METHODS.includes(call.method) ? call.method : 'ANY';
    const path = pathOf(call.url);
    const key = `${method} ${path}`;
    const route = routes.get(key) ?? newRoute(method, path);
    route.response = answerOf(call.response);
    routes.set(key, route);
  }
  return [...routes.values()].slice(0, MAX_ROUTES);
}

/** Such as http://127.0.0.1:4010 */
export const baseUrl = (port) => `http://127.0.0.1:${port}`;
