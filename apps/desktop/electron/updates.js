/**
 * Tells whether a newer Reqo is out, from the latest release on GitHub. It only asks: the user downloads the installer
 * from the release page, so nothing is installed without them and no signing is needed. Asked once at each start of
 * an installed app, unless turned off in Settings. GitHub sees the address it comes from, and nothing else is sent.
 */
const RELEASES = 'https://api.github.com/repos/ks209/Reqo/releases/latest';
const PAGE = /^https:\/\/github\.com\/ks209\/(Reqo|FlowForge)\/releases\/tag\/app-v[0-9A-Za-z.-]+$/;

/** [major, minor, patch] of a version such as 0.1.0 or app-v0.2.1, or null. */
function parse(version) {
  const match = /^(?:app-v|v)?(\d+)\.(\d+)\.(\d+)$/.exec(String(version ?? '').trim());
  return match ? match.slice(1, 4).map(Number) : null;
}

function newer(candidate, current) {
  const a = parse(candidate);
  const b = parse(current);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/**
 * @param fetch a fetch function, so tests need no network
 * @returns {version, url} of a newer release, or null when there is none or GitHub cannot be reached
 */
async function latestRelease({ currentVersion, fetch = globalThis.fetch, timeoutMs = 10_000 }) {
  try {
    const response = await fetch(RELEASES, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Reqo' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    const release = await response.json();
    if (release?.draft || release?.prerelease) return null;
    const url = String(release?.html_url ?? '');
    if (!newer(release?.tag_name, currentVersion) || !PAGE.test(url)) return null;
    return { version: parse(release.tag_name).join('.'), url };
  } catch {
    return null;
  }
}

/**
 * Whether to look for a newer release, remembered in `file`, and what was found. On by default in an installed app.
 *
 * @param openExternal opens a page in the user's browser
 * @param onFound      called with { version, url } when a newer release is found
 */
function createUpdates({ file, currentVersion, packaged, openExternal, onFound, fetch, fs = require('node:fs') }) {
  let enabled = true;
  try {
    enabled = JSON.parse(fs.readFileSync(file, 'utf8')).check !== false;
  } catch {
    // Not chosen yet.
  }
  let latest = null;
  const check = async () => {
    if (!packaged || !enabled) return;
    latest = await latestRelease({ currentVersion, fetch });
    if (latest) onFound?.(latest);
  };
  return {
    check,
    state: () => ({ enabled, packaged, current: currentVersion, latest }),
    async setEnabled(value) {
      enabled = value === true;
      await fs.promises.writeFile(file, JSON.stringify({ check: enabled }), 'utf8');
      if (enabled && !latest) await check();
      return { enabled, packaged, current: currentVersion, latest };
    },
    /** Opens the page of the release that was found, and no other. */
    async open() {
      if (!latest || !PAGE.test(latest.url)) throw new Error('No newer version was found.');
      await openExternal(latest.url);
    },
  };
}

module.exports = { latestRelease, newer, createUpdates, PAGE };
