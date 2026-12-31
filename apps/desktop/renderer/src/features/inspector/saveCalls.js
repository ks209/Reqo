import { CREDENTIAL } from '@/lib/credentials';
import { capturedRequest } from './capturedRequest';

const MAX_NAME = 120;
/** What the backend allows in one workflow. */
export const MAX_STEPS = 500;
const ROW = 100; // as the workflow editor places steps below each other

/**
 * Turns captured calls, oldest first, into the requests to save: one for each different call, so that a call the app
 * made again is saved once. `order` has the key of each call's request, in the calls' order.
 */
export function requestsFrom(calls, { leaveOutCredentials }) {
  const requests = new Map();
  const order = [];
  for (const call of calls) {
    const kept = leaveOutCredentials
      ? { ...call, requestHeaders: call.requestHeaders.filter(({ name }) => !CREDENTIAL.test(name)) }
      : call;
    const key = `${call.method} ${call.url}\n${call.requestBody?.text ?? ''}`;
    if (!requests.has(key)) {
      requests.set(key, { key, name: requestName(call), definition: capturedRequest(kept).definition });
    }
    order.push(key);
  }
  return { requests: [...requests.values()], order };
}

/** Such as "GET /v1/orders?page=1", which is what tells calls apart in a collection. */
function requestName({ method, url }) {
  let name;
  try {
    const { pathname, search } = new URL(url);
    name = `${method} ${pathname}${search}`;
  } catch {
    name = `${method} ${url}`;
  }
  return name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name;
}

/** A workflow that sends the saved requests one after the other. `requestIds` has one id a step. */
export function workflowFrom(name, requestIds) {
  const nodes = requestIds.map((requestId, index) => ({
    id: crypto.randomUUID(),
    name: '',
    x: 0,
    y: index * ROW,
    config: { type: 'HTTP_REQUEST', requestId },
  }));
  const edges = nodes.slice(1).map((node, index) => ({ source: nodes[index].id, target: node.id, branch: null }));
  return { name, nodes, edges };
}

/** Such as "Fleet 2026-12-18 14:05", after the app the calls came from. */
export function defaultName(calls, now = new Date()) {
  const apps = [...new Set(calls.map(({ app }) => app.split(' · ')[0]))];
  const pad = (number) => String(number).padStart(2, '0');
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return `${apps.length === 1 ? apps[0] : 'Captured calls'} ${date}`.slice(0, MAX_NAME);
}
