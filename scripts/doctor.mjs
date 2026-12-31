// Checks what building and running Reqo from source needs, and says how to fix what is missing.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let problems = 0;
const ok = (text) => console.log(`  ok    ${text}`);
const bad = (text, fix) => {
  problems += 1;
  console.log(`  FIX   ${text}\n        ${fix}`);
};
const note = (text, fix) => console.log(`  note  ${text}\n        ${fix}`);

console.log('Reqo needs:');

const major = Number(process.versions.node.split('.')[0]);
if (major >= 24) ok(`Node ${process.versions.node}`);
else bad(`Node ${process.versions.node} runs this, and Reqo needs 24 or newer.`, 'Install Node 24, or use "npm run setup", which uses the Node pinned in package.json.');

if (existsSync(join(root, 'node_modules', 'electron')) && existsSync(join(root, 'node_modules', 'vite'))) ok('npm packages');
else bad('The npm packages are not installed.', 'Run "npm run setup".');

const { findJavaHome } = await import('./java.mjs');
const javaHome = findJavaHome();
if (javaHome) ok(`Java 21 JDK in ${javaHome}`);
else bad('No Java 21 JDK was found.', 'Install one, such as Eclipse Temurin 21, or set REQO_JAVA_HOME to its folder.');

const jar = join(root, 'apps', 'backend', 'target', 'reqo-backend.jar');
if (existsSync(jar)) ok(`Backend JAR, built ${statSync(jar).mtime.toLocaleString()}`);
else note('The backend has not been built yet.', '"npm run dev" builds it, or run "npm run build".');

console.log('\nOnly for the Android inspector:');
const sdk = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT, process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Android', 'Sdk'), join(homedir(), 'Library', 'Android', 'sdk'), join(homedir(), 'Android', 'Sdk')]
  .filter(Boolean)
  .map((folder) => join(folder, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb'))
  .find((file) => existsSync(file));
let adb = sdk;
if (!adb) {
  try {
    execFileSync('adb', ['version'], { stdio: 'ignore' });
    adb = 'adb on the PATH';
  } catch {
    adb = null;
  }
}
if (adb) ok(`adb (${adb})`);
else note('adb was not found, so Connect over USB cannot work.', 'Install Android Studio, or the Android SDK platform tools.');

const version = readFileSync(join(root, 'packages', 'inspector', 'pom.xml'), 'utf8').match(/<version>([^<]+)<\/version>/)?.[1];
if (version) ok(`Inspector library ${version}`);

console.log(problems ? `\n${problems} to fix.` : '\nAll set. Run "npm run dev".');
process.exit(problems ? 1 : 0);
