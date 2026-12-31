import { readFile } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const NOT_RUNNING =
  'Reqo is not open, or AI assistants are not allowed in. Open Reqo, then turn on "Let AI assistants use Reqo" in Settings.';

/** Where Reqo writes how to reach it, while assistants are allowed in. */
export function connectionFiles(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.REQO_AGENT_FILE) return [env.REQO_AGENT_FILE];
  const base =
    platform === 'win32'
      ? (env.APPDATA ?? path.join(home, 'AppData', 'Roaming'))
      : platform === 'darwin'
        ? path.join(home, 'Library', 'Application Support')
        : (env.XDG_CONFIG_HOME ?? path.join(home, '.config'));
  // Data of the app before it was renamed stays where it was when it could not be moved.
  return ['Reqo', 'FlowForge'].map((folder) => path.join(base, folder, 'agent.json'));
}

export class ReqoError extends Error {
  constructor(message, code) {
    super(message);
    this.code = code;
  }
}

/** Longer than the longest request (300 s) and Reqo's own grace, so that a call never ends here while it goes on there. */
const CALL_TIMEOUT_MS = 330_000;

/** Posts JSON and gives the status and the answer's text. Unlike fetch, it does not give up after 5 minutes by itself. */
function postJson(url, { headers, body, signal }) {
  return new Promise((resolve, reject) => {
    const fail = (error) => reject(signal.aborted ? signal.reason : error);
    const request = http.request(url, { method: 'POST', headers, signal }, (response) => {
      const chunks = [];
      response.on('error', fail);
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ status: response.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
    });
    request.on('error', fail);
    request.end(body);
  });
}

/**
 * Calls an operation of the running Reqo. The file is read at every call, as Reqo makes a new port and token each time
 * it starts.
 */
export function createClient({ files = connectionFiles(), post = postJson, timeoutMs = CALL_TIMEOUT_MS } = {}) {
  async function locate() {
    for (const file of files) {
      try {
        const { port, token } = JSON.parse(await readFile(file, 'utf8'));
        if (Number.isInteger(port) && typeof token === 'string') return { port, token };
      } catch {
        // Not there: try the next one.
      }
    }
    throw new ReqoError(NOT_RUNNING, 'NOT_RUNNING');
  }

  return async function call(operation, ...args) {
    const { port, token } = await locate();
    let response;
    try {
      response = await post(`http://127.0.0.1:${port}/call`, {
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ operation, args }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      if (error.name === 'TimeoutError') throw new ReqoError('Reqo did not answer in time. What was asked may still go on, so look before asking again.', 'TIMEOUT');
      throw new ReqoError(NOT_RUNNING, 'NOT_RUNNING');
    }
    let result = null;
    try {
      result = JSON.parse(response.text);
    } catch {
      // Explained below.
    }
    if (!result) throw new ReqoError(`Reqo answered with status ${response.status}.`, 'BAD_RESPONSE');
    if (!result.ok) {
      const { code = 'FAILED', message = 'Reqo could not do that.', fields } = result.error ?? {};
      const details = fields ? ` ${Object.entries(fields).map(([name, text]) => `${name}: ${text}`).join('; ')}` : '';
      throw new ReqoError(`${message}${details}`, code);
    }
    return result.data;
  };
}
