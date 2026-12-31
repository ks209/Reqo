const http = require('node:http');

/**
 * The part of fetch that Reqo needs to call its own servers. The real fetch gives up when the headers of a response
 * take 5 minutes, which is as long as a request may last. Here only `signal` sets a limit.
 */
function localFetch(url, { method = 'GET', headers = {}, body, signal } = {}) {
  return new Promise((resolve, reject) => {
    const fail = (error) => reject(signal?.aborted ? signal.reason : error);
    const request = http.request(url, { method, headers, signal }, (response) => {
      const chunks = [];
      response.on('error', fail);
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        const status = response.statusCode;
        resolve({ status, ok: status >= 200 && status < 300, text: async () => text, json: async () => JSON.parse(text) });
      });
    });
    request.on('error', fail);
    request.end(body);
  });
}

module.exports = { localFetch };
