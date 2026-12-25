import { CREDENTIAL } from '@/features/requests/ResponsePanel';

const HIDDEN = '(left out)';

/**
 * Writes captured calls as an HTTP Archive (HAR 1.2), which browsers' developer tools, Charles and Postman can open.
 *
 * @param calls              in full, as the backend gives them
 * @param leaveOutCredentials replaces the values of headers such as Authorization and Cookie
 */
export function toHar(calls, { leaveOutCredentials = false } = {}) {
  const headers = (list) =>
    list.map(({ name, value }) => ({ name, value: leaveOutCredentials && CREDENTIAL.test(name) ? HIDDEN : value }));
  const entries = calls.map((call) => {
    const { requestBody, response } = call;
    const entry = {
      startedDateTime: new Date(call.startedAt).toISOString(),
      time: call.durationMs,
      request: {
        method: call.method,
        url: call.url,
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: headers(call.requestHeaders),
        queryString: queryOf(call.url),
        headersSize: -1,
        bodySize: requestBody ? requestBody.sizeBytes : 0,
      },
      response: {
        status: response?.status ?? 0,
        statusText: response?.reason ?? '',
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: headers(response?.headers ?? []),
        content: {
          size: response?.sizeBytes ?? 0,
          mimeType: response?.contentType ?? '',
          ...(response?.body ? { text: response.body } : call.responseImage ? { text: call.responseImage, encoding: 'base64' } : {}),
        },
        redirectURL: '',
        headersSize: -1,
        bodySize: response ? response.sizeBytes : -1,
      },
      cache: {},
      timings: { send: 0, wait: call.durationMs, receive: 0 },
      comment: call.app,
    };
    if (requestBody) {
      entry.request.postData = { mimeType: requestBody.contentType ?? '', text: requestBody.text ?? '' };
    }
    if (call.error) entry._error = call.error;
    return entry;
  });
  return JSON.stringify({ log: { version: '1.2', creator: { name: 'Reqo', version: '0.2.1' }, entries } }, null, 2);
}

function queryOf(url) {
  try {
    return [...new URL(url).searchParams].map(([name, value]) => ({ name, value }));
  } catch {
    return [];
  }
}
