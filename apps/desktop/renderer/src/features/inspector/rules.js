/**
 * Rules that connected apps apply to their calls: answer them with a made-up response, slow them down or fail them.
 * The backend checks them and gives them to the apps, which hold them only while they are connected.
 */

export const OUTCOMES = [
  ['MOCK', 'Answer with'],
  ['FAIL', 'Fail'],
  ['PASS', 'Let it through'],
];

export const FAILURES = [
  ['TIMEOUT', 'Time out'],
  ['OFFLINE', 'No connection'],
  ['RESET', 'Connection reset'],
];

/** Bytes per second. 0 is as fast as the network gives it. */
export const SPEEDS = [
  [0, 'Full speed'],
  [100_000, 'Slow 4G, 100 KB/s'],
  [25_000, '3G, 25 KB/s'],
  [5_000, '2G, 5 KB/s'],
  [1_000, 'Very slow, 1 KB/s'],
];

export const METHODS = ['', 'GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

const newId = () => crypto.randomUUID();

export function blankRule(changes = {}) {
  return {
    id: newId(),
    enabled: true,
    method: '',
    urlContains: '',
    outcome: 'MOCK',
    delayMs: 0,
    bytesPerSecond: 0,
    status: 200,
    contentType: 'application/json',
    body: '',
    failure: 'TIMEOUT',
    ...changes,
  };
}

/** A rule for calls like this one, to change before saving. `kind` is 'mock', 'slow' or 'fail'. */
export function ruleFor(call, kind) {
  const match = { method: call.method, urlContains: call.url.split(/[?#]/)[0] };
  if (kind === 'slow') return blankRule({ ...match, outcome: 'PASS', delayMs: 3000 });
  if (kind === 'fail') return blankRule({ ...match, outcome: 'FAIL', failure: 'TIMEOUT' });
  const response = call.response;
  return blankRule({
    ...match,
    outcome: 'MOCK',
    status: response?.status ?? 200,
    contentType: response?.contentType || 'application/json',
    body: response?.body ?? '',
  });
}

const seconds = (ms) => (ms % 1000 === 0 ? `${ms / 1000} s` : `${(ms / 1000).toFixed(1)} s`);

/** What calls are marked with once the rule changed them. The backend makes the same. */
export function ruleLabel(rule) {
  const label = {
    MOCK: `Mocked ${rule.status}`,
    FAIL: { TIMEOUT: 'Timed out', OFFLINE: 'Offline', RESET: 'Connection reset' }[rule.failure],
    PASS: rule.bytesPerSecond > 0 ? 'Slow network' : 'Delayed',
  }[rule.outcome];
  return rule.delayMs > 0 && rule.outcome !== 'PASS' ? `${label} after ${seconds(rule.delayMs)}` : label;
}

/** Which calls, in a few words. */
export function ruleMatch(rule) {
  const where = rule.urlContains ? `URLs with ${rule.urlContains}` : 'every URL';
  return rule.method ? `${rule.method} to ${where}` : `Calls to ${where}`;
}

/** What it does, in a few words. */
export function ruleEffect(rule) {
  const parts = [];
  if (rule.outcome === 'MOCK') parts.push(`answer ${rule.status}`);
  if (rule.outcome === 'FAIL') parts.push(FAILURES.find(([id]) => id === rule.failure)[1].toLowerCase());
  if (rule.delayMs > 0) parts.push(`wait ${seconds(rule.delayMs)}`);
  if (rule.bytesPerSecond > 0) parts.push(`${SPEEDS.find(([speed]) => speed === rule.bytesPerSecond)?.[1] ?? `${rule.bytesPerSecond} B/s`}`);
  return parts.length > 0 ? parts.join(', ') : 'nothing yet';
}
