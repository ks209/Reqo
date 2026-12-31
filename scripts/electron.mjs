import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { requireJavaHome } from './java.mjs';

const desktopDir = fileURLToPath(new URL('../apps/desktop', import.meta.url));
const requireFromDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));

export function requireBuilt(path, command) {
  if (!existsSync(fileURLToPath(new URL(`../${path}`, import.meta.url)))) {
    console.error(`${path} is missing. Run "${command}" first.`);
    process.exit(1);
  }
}

const root = fileURLToPath(new URL('..', import.meta.url));

/** The time of the newest file under a folder, or 0. */
function newest(path) {
  let stat;
  try {
    stat = statSync(path);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) return stat.mtimeMs;
  return readdirSync(path).reduce((latest, name) => Math.max(latest, newest(join(path, name))), 0);
}

/** Builds the backend JAR when it is missing or older than its sources, so a fresh clone starts with one command. */
export function ensureBackend() {
  const jar = join(root, 'apps/backend/target/reqo-backend.jar');
  const built = existsSync(jar) ? statSync(jar).mtimeMs : 0;
  const sources = Math.max(newest(join(root, 'apps/backend/src/main')), newest(join(root, 'apps/backend/pom.xml')));
  if (built >= sources) return;
  console.log(built ? 'The backend changed since its last build. Building it…' : 'Building the backend for the first time…');
  const { status } = spawnSync(process.execPath, [join(root, 'scripts/mvn.mjs'), '-B', '-ntp', '-q', 'package', '-DskipTests'], {
    cwd: root,
    stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
}

/** Starts the desktop app and resolves with its exit code. */
export function runElectron(extraEnv = {}) {
  const env = { ...process.env, REQO_JAVA_HOME: requireJavaHome(), ...extraEnv };
  // Some editors export this, and it would make Electron run as plain Node.
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(requireFromDesktop('electron'), [desktopDir], { env, stdio: 'inherit' });
  return new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
}
