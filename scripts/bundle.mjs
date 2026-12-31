// Collects what an installed Reqo needs besides Electron, in apps/desktop/bundle: the backend JAR, a Java runtime with
// only the parts it uses, and the MCP server in one file. The runtime is for the system this runs on, so each
// installer is built on its own system. Run "npm run build" first.
import { execFileSync } from 'node:child_process';
import { chmodSync, copyFileSync, lstatSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { requireBuilt } from './electron.mjs';
import { requireJavaHome } from './java.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const bundle = path.join(root, 'apps', 'desktop', 'bundle');
const JAR = 'apps/backend/target/reqo-backend.jar';

requireBuilt(JAR, 'npm run build');
requireBuilt('apps/desktop/dist/index.html', 'npm run build');
rmSync(bundle, { recursive: true, force: true });
mkdirSync(path.join(bundle, 'backend'), { recursive: true });
copyFileSync(path.join(root, JAR), path.join(bundle, 'backend', 'reqo-backend.jar'));

const java = requireJavaHome();
console.log(`Making a Java runtime from ${java}`);
execFileSync(
  path.join(java, 'bin', process.platform === 'win32' ? 'jlink.exe' : 'jlink'),
  [
    '--add-modules',
    // java.se, and what Spring, Tomcat, SQLite, the mock servers and HTTPS use beyond it.
    ['java.se', 'jdk.unsupported', 'jdk.httpserver', 'jdk.crypto.ec', 'jdk.zipfs', 'jdk.charsets', 'jdk.management', 'jdk.naming.dns'].join(','),
    '--strip-java-debug-attributes',
    '--no-header-files',
    '--no-man-pages',
    '--compress=zip-6',
    '--generate-cds-archive', // the faster start (electron/fast-start.js) builds on it
    '--output',
    path.join(bundle, 'jre'),
  ],
  { stdio: 'inherit' },
);

// jlink makes some files read-only, and codesign on macOS has to write to those it signs.
for (const name of readdirSync(path.join(bundle, 'jre'), { recursive: true })) {
  const file = path.join(bundle, 'jre', name);
  const stats = lstatSync(file);
  if (stats.isFile()) chmodSync(file, stats.mode | 0o200);
}

// Vite belongs to the desktop app. The MCP server needs its packages with it, as an installed app has no node_modules.
const requireFromDesktop = createRequire(path.join(root, 'apps', 'desktop', 'package.json'));
const { build } = await import(pathToFileURL(path.join(path.dirname(requireFromDesktop.resolve('vite/package.json')), 'dist', 'node', 'index.js')));
await build({
  configFile: false,
  root: path.join(root, 'apps', 'mcp'),
  logLevel: 'warn',
  ssr: { noExternal: true },
  build: {
    ssr: 'server.mjs',
    target: 'node20',
    outDir: path.join(bundle, 'mcp'),
    emptyOutDir: true,
    rollupOptions: { output: { entryFileNames: 'server.mjs', codeSplitting: false } },
  },
});
// Without it, Node looks for one further up.
writeFileSync(path.join(bundle, 'mcp', 'package.json'), '{ "name": "reqo-mcp", "private": true, "type": "module" }\n');
console.log(`Ready in ${bundle}`);
