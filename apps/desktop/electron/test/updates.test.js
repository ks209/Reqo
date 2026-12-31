import { describe, expect, it } from 'vitest';
import { createUpdates, latestRelease, newer } from '../updates.js';

const answer = (body, ok = true) => async () => ({ ok, json: async () => body });
const release = (tag, extra = {}) => ({
  tag_name: tag,
  html_url: `https://github.com/ks209/Reqo/releases/tag/${tag}`,
  draft: false,
  prerelease: false,
  ...extra,
});

describe('updates', () => {
  it('compares versions by number', () => {
    expect(newer('app-v0.10.0', '0.9.9')).toBe(true);
    expect(newer('app-v0.1.0', '0.1.0')).toBe(false);
    expect(newer('app-v0.0.9', '0.1.0')).toBe(false);
    expect(newer('nightly', '0.1.0')).toBe(false);
  });

  it('tells of a newer release, with its page', async () => {
    expect(await latestRelease({ currentVersion: '0.1.0', fetch: answer(release('app-v0.2.0')) })).toEqual({
      version: '0.2.0',
      url: 'https://github.com/ks209/Reqo/releases/tag/app-v0.2.0',
    });
  });

  it('says nothing for the same version, drafts, pre-releases, other pages or errors', async () => {
    const none = async (fetch) => expect(await latestRelease({ currentVersion: '0.1.0', fetch })).toBeNull();
    await none(answer(release('app-v0.1.0')));
    await none(answer(release('app-v0.2.0', { prerelease: true })));
    await none(answer(release('app-v0.2.0', { html_url: 'https://example.com/reqo.exe' })));
    await none(answer({}, false));
    await none(async () => {
      throw new Error('offline');
    });
  });

  it('remembers the choice, looks only in an installed app, and opens only the release it found', async () => {
    const files = {};
    const fs = {
      readFileSync: (file) => {
        if (!(file in files)) throw new Error('missing');
        return files[file];
      },
      promises: { writeFile: async (file, text) => (files[file] = text) },
    };
    const opened = [];
    const found = [];
    const make = (packaged) =>
      createUpdates({
        file: 'updates.json',
        currentVersion: '0.1.0',
        packaged,
        openExternal: async (url) => opened.push(url),
        onFound: (latest) => found.push(latest.version),
        fetch: answer(release('app-v0.2.0')),
        fs,
      });

    const development = make(false);
    await development.check();
    expect(development.state().latest).toBeNull();
    await expect(development.open()).rejects.toThrow('No newer version');

    const installed = make(true);
    expect(installed.state().enabled).toBe(true);
    await installed.check();
    expect(found).toEqual(['0.2.0']);
    await installed.open();
    expect(opened).toEqual(['https://github.com/ks209/Reqo/releases/tag/app-v0.2.0']);

    await installed.setEnabled(false);
    expect(make(true).state().enabled).toBe(false);
  });
});
