// Runs the app with Vite hot reload for the renderer. The backend runs from its JAR.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { ensureBackend, runElectron } from './electron.mjs';

ensureBackend();

const requireFromDesktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const { createServer } = await import(pathToFileURL(requireFromDesktop.resolve('vite')));
const desktopDir = fileURLToPath(new URL('../apps/desktop', import.meta.url));
const server = await createServer({ configFile: `${desktopDir}/vite.config.mjs` });
await server.listen();

const code = await runElectron({ VITE_DEV_SERVER_URL: server.resolvedUrls.local[0] });
await server.close();
process.exit(code);
