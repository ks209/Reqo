const { spawn: nodeSpawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { EventEmitter } = require('node:events');
const { createInterface } = require('node:readline');
const { localFetch } = require('./local-fetch');

const TOKEN_HEADER = 'X-Reqo-Token';
const READY_LINE = /^REQO_READY port=(\d+)$/;

const DEFAULTS = {
  startupTimeoutMs: 60_000,
  shutdownTimeoutMs: 10_000,
  requestTimeoutMs: 30_000,
  maxAutoRestarts: 2,
  // A run at least this long counts as healthy and resets the restart budget.
  stableRunMs: 60_000,
};

// Tuned for a small memory footprint and a quick start: the backend serves one person.
const JVM_OPTIONS = ['-Xmx384m', '-Xss512k', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1', '-XX:MaxHeapFreeRatio=30', '-XX:MinHeapFreeRatio=10'];

/**
 * Owns the Spring Boot process: start, readiness, requests, crash recovery and shutdown.
 *
 * States: stopped, starting, ready, stopping, failed. Emits "status" on every change.
 * Closing the child's stdin asks it to shut down gracefully, and also happens if Electron dies.
 */
class BackendManager extends EventEmitter {
  #options;
  #child = null;
  #exited = Promise.resolve();
  #startPromise = null;
  #connection = null;
  #restarts = 0;
  #readyAt = 0;
  #status = { state: 'stopped', version: null, error: null };

  /**
   * @param options javaPath, jarPath, dataDir, getEncryptionKey (async), and optional overrides of DEFAULTS,
   *   spawn, fetch, log and launchArgs, which gives what follows the JVM options (by default, the JAR)
   */
  constructor(options) {
    super();
    this.#options = {
      ...DEFAULTS,
      spawn: nodeSpawn,
      fetch: localFetch,
      log: () => {},
      launchArgs: () => ['-jar', options.jarPath],
      ...options,
    };
  }

  get status() {
    return this.#status;
  }

  /** Starts the backend. Resolves once the attempt has finished, with the state ready or failed. */
  start() {
    if (this.#status.state === 'ready' || this.#status.state === 'stopping') return Promise.resolve();
    this.#startPromise ??= this.#launch().finally(() => {
      this.#startPromise = null;
    });
    return this.#startPromise;
  }

  /** Starts again on the user's request, with a fresh automatic restart budget. */
  restart() {
    this.#restarts = 0;
    return this.start();
  }

  async stop() {
    const child = this.#child;
    this.#connection = null;
    if (!child) {
      this.#setStatus('stopped');
      return;
    }
    this.#setStatus('stopping');
    await this.#terminate(child);
    this.#setStatus('stopped');
  }

  /** Calls the backend. Returns { ok, data } or { ok, error } and never throws, so results can cross IPC. */
  async request(method, path, body, { timeoutMs = this.#options.requestTimeoutMs } = {}) {
    if (!this.#connection) {
      return failure('BACKEND_UNAVAILABLE', 'The local backend is not running.');
    }
    try {
      const response = await this.#send(this.#connection, method, path, body, timeoutMs);
      const text = await response.text();
      const payload = text ? JSON.parse(text) : null;
      if (response.ok) return { ok: true, data: payload };
      return failure(
        payload?.code ?? `HTTP_${response.status}`,
        payload?.detail ?? `The backend returned status ${response.status}.`,
        payload?.errors,
      );
    } catch (error) {
      this.#options.log(`Request ${method} ${path} failed: ${error.message}`);
      return failure('BACKEND_UNREACHABLE', 'The local backend did not respond.');
    }
  }

  async #launch() {
    const { javaPath, launchArgs, dataDir, getEncryptionKey, spawn, startupTimeoutMs, log } = this.#options;
    this.#setStatus('starting');

    let encryptionKey;
    try {
      encryptionKey = await getEncryptionKey();
    } catch (error) {
      if (this.#status.state === 'starting') this.#setStatus('failed', { error: error.message });
      return;
    }
    if (this.#status.state !== 'starting') return; // stop() was called meanwhile

    const token = randomBytes(32).toString('hex');
    const child = spawn(javaPath, [...JVM_OPTIONS, ...launchArgs()], {
      // Environment variables, unlike arguments, are not visible in process listings.
      env: {
        ...process.env,
        REQO_DATA_DIR: dataDir,
        REQO_AUTH_TOKEN: token,
        REQO_ENCRYPTION_KEY: encryptionKey,
        REQO_DESKTOP_MANAGED: 'true',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    this.#child = child;
    child.stdin.on('error', () => {}); // The pipe breaks when the process dies; "exit" reports that.

    let timer;
    const ready = new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(new Error('The backend took too long to start.')), startupTimeoutMs);
      createInterface({ input: child.stdout }).on('line', (line) => {
        const match = READY_LINE.exec(line.trim());
        if (match) resolve(Number(match[1]));
        else log(line);
      });
      createInterface({ input: child.stderr }).on('line', log);
      this.#exited = new Promise((resolveExit) => {
        child.once('error', (error) => {
          reject(new Error(`The backend could not be started: ${error.message}`));
          // Without a pid the process never existed, so no "exit" event will follow.
          if (child.pid === undefined) resolveExit();
        });
        child.once('exit', (code, signal) => {
          reject(new Error(`The backend stopped during startup (${describeExit(code, signal)}).`));
          resolveExit();
          this.#onExit(child, code, signal);
        });
      });
    });

    try {
      const port = await ready;
      const connection = { baseUrl: `http://127.0.0.1:${port}`, token };
      const response = await this.#send(connection, 'GET', '/api/health');
      if (!response.ok) throw new Error(`The backend health check returned status ${response.status}.`);
      const health = await response.json();
      if (this.#child !== child || this.#status.state !== 'starting') return; // stopped or died meanwhile
      this.#connection = connection;
      this.#readyAt = Date.now();
      this.#setStatus('ready', { version: health.version });
    } catch (error) {
      if (this.#status.state !== 'starting') return; // stop() was called, which is not a failure
      await this.#terminate(child);
      if (this.#status.state === 'starting') this.#setStatus('failed', { error: error.message });
    } finally {
      clearTimeout(timer);
    }
  }

  #onExit(child, code, signal) {
    if (this.#child !== child) return;
    this.#child = null;
    this.#connection = null;
    // Startup failures are reported by #launch and requested stops by stop().
    if (this.#status.state !== 'ready') return;

    const { maxAutoRestarts, stableRunMs, log } = this.#options;
    const reason = `The backend stopped unexpectedly (${describeExit(code, signal)}).`;
    log(reason);
    if (Date.now() - this.#readyAt >= stableRunMs) this.#restarts = 0;
    if (this.#restarts >= maxAutoRestarts) {
      this.#setStatus('failed', { error: reason });
      return;
    }
    this.#restarts += 1;
    this.#setStatus('starting');
    this.start();
  }

  async #terminate(child) {
    const exited = this.#exited;
    child.stdin.end();
    const timer = setTimeout(() => {
      this.#options.log('The backend did not shut down in time, forcing it to stop.');
      child.kill('SIGKILL');
    }, this.#options.shutdownTimeoutMs);
    await exited;
    clearTimeout(timer);
    if (this.#child === child) this.#child = null;
  }

  #send({ baseUrl, token }, method, path, body, timeoutMs = this.#options.requestTimeoutMs) {
    return this.#options.fetch(baseUrl + path, {
      method,
      headers: {
        [TOKEN_HEADER]: token,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  }

  #setStatus(state, { version = null, error = null } = {}) {
    this.#status = { state, version, error };
    this.emit('status', this.#status);
  }
}

function failure(code, message, fields) {
  return { ok: false, error: { code, message, fields: fields ?? null } };
}

function describeExit(code, signal) {
  return signal ? `signal ${signal}` : `exit code ${code}`;
}

module.exports = { BackendManager, JVM_OPTIONS };
