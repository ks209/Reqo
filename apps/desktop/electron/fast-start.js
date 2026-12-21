const { spawn: nodeSpawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const JAR_NAME = 'reqo-backend.jar';
const ARCHIVE = 'app.jsa';
const DONE = 'done';
// The cache's own messages would otherwise reach the backend's output.
const QUIET = '-Xlog:cds*=off';

/**
 * Makes the backend start about twice as fast, from the second launch of a JAR on. Java's class data sharing (CDS) keeps
 * the classes it loads, already parsed and checked, in a file that later starts map at once. It needs the JAR unpacked,
 * so this unpacks it into `cacheDir` and records the file there with a start that stops as soon as Spring is ready,
 * on a throwaway data folder, at low priority, after the backend is up. Until then, and whenever anything is amiss, the
 * backend starts from the JAR as before: a file Java cannot use is ignored by Java itself.
 *
 * The folder is named after the JAR's size and time, so a new build is unpacked again and an old one removed.
 *
 * @param jvmOptions the options the backend runs with, which the recording must share
 */
function createFastStart({ javaPath, jarPath, cacheDir, jvmOptions, spawn = nodeSpawn, log = () => {} }) {
  let preparing = null;
  let child = null;
  let cancelled = false;

  const folder = () => {
    const { size, mtimeMs } = fs.statSync(jarPath);
    return path.join(cacheDir, `${size}-${Math.trunc(mtimeMs)}`);
  };

  /** Run a Java process to its end. Resolves with its exit code. */
  const run = (args, options = {}) =>
    new Promise((resolve) => {
      if (cancelled) {
        resolve(-1);
        return;
      }
      child = spawn(javaPath, args, { stdio: 'ignore', windowsHide: true, ...options });
      child.once('error', (error) => {
        log(`Could not run Java: ${error.message}`);
        resolve(-1);
      });
      child.once('exit', (code) => resolve(code ?? -1));
      try {
        if (child.pid) os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {
        // Only slower for others.
      }
    }).finally(() => {
      child = null;
    });

  async function prepare() {
    const target = folder();
    if (fs.existsSync(path.join(target, DONE))) return true;
    await fs.promises.mkdir(cacheDir, { recursive: true });
    // Older builds, and what an interrupted attempt left.
    for (const name of await fs.promises.readdir(cacheDir)) {
      await fs.promises.rm(path.join(cacheDir, name), { recursive: true, force: true }).catch(() => {});
    }

    // The archive names the files it was made from, so it is made where they will stay.
    let code = await run(['-Djarmode=tools', '-jar', jarPath, 'extract', '--destination', target]);
    if (code !== 0) return fail(`Unpacking the backend failed (${code}).`, target);

    const dataDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'reqo-cds-'));
    try {
      code = await run(
        [...jvmOptions, `-XX:ArchiveClassesAtExit=${path.join(target, ARCHIVE)}`, QUIET, '-Dspring.context.exit=onRefresh', '-jar', path.join(target, JAR_NAME)],
        {
          env: {
            ...process.env,
            REQO_DATA_DIR: dataDir,
            REQO_AUTH_TOKEN: randomBytes(32).toString('hex'),
            REQO_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
            REQO_DESKTOP_MANAGED: 'false',
          },
        },
      );
    } finally {
      await fs.promises.rm(dataDir, { recursive: true, force: true }).catch(() => {});
    }
    if (code !== 0 || !fs.existsSync(path.join(target, ARCHIVE))) return fail(`Recording the class cache failed (${code}).`, target);
    await fs.promises.writeFile(path.join(target, DONE), '');
    log('The backend will start faster from the next launch.');
    return true;
  }

  async function fail(message, target) {
    if (!cancelled) log(message);
    await fs.promises.rm(target, { recursive: true, force: true }).catch(() => {});
    return false;
  }

  return {
    /** What follows the JVM options: the unpacked JAR and its cache when they are ready, and otherwise the JAR. */
    launchArgs() {
      try {
        const target = folder();
        if (fs.existsSync(path.join(target, DONE))) {
          return [`-XX:SharedArchiveFile=${path.join(target, ARCHIVE)}`, QUIET, '-jar', path.join(target, JAR_NAME)];
        }
      } catch {
        // No JAR to stat: the start reports that.
      }
      return ['-jar', jarPath];
    },

    /** Prepares the next start, once. Resolves with whether it is ready. Never rejects. */
    prepare() {
      preparing ??= prepare().catch((error) => {
        log(`Preparing a faster start failed: ${error.message}`);
        return false;
      });
      return preparing;
    },

    /** Stops what is running, as Reqo quits. The next launch begins again. */
    cancel() {
      cancelled = true;
      child?.kill();
    },
  };
}

module.exports = { createFastStart };
