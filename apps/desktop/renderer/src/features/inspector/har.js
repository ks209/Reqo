import { CREDENTIAL, LEFT_OUT, redactText, redactUrl } from '@/lib/credentials';

/**
 * Writes captured calls as an HTTP Archive (HAR 1.2), which browsers' developer tools, Charles and Postman can open.
 *
 * @param calls              in full, as the backend gives them
 * @param leaveOutCredentials replaces the values of headers, parameters and fields of bodies that are named like
 *                           credentials, such as Authorization, api_key and password
 */
export function toHar(calls, { leaveOutCredentials = false } = {}) {
  const clean = (text, contentType) => (leaveOutCredentials ? redactText(text, contentType) : text);
  const headers = (list) =>
    list.map(({ name, value }) => ({ name, value: leaveOutCredentials && CREDENTIAL.test(name) ? LEFT_OUT : clean(value) }));
  const entries = calls.map((call) => {
    const { requestBody, response } = call;
    const url = leaveOutCredentials ? redactUrl(call.url) : call.url;
    const entry = {
      startedDateTime: new Date(call.startedAt).toISOString(),
      time: call.durationMs,
      request: {
        method: call.method,
        url,
        httpVersion: 'HTTP/1.1',
        cookies: [],
        headers: headers(call.requestHeaders),
        queryString: queryOf(url),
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
          ...(response?.body
            ? { text: clean(response.body, response.contentType) }
            : call.responseImage
              ? { text: call.responseImage, encoding: 'base64' }
              : {}),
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
      entry.request.postData = { mimeType: requestBody.contentType ?? '', text: clean(requestBody.text ?? '', requestBody.contentType) };
    }
    if (call.error) entry._error = clean(call.error);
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
