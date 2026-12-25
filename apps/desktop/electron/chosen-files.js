const path = require('node:path');
const { readFile, stat, writeFile } = require('node:fs/promises');

const MAX_REMEMBERED = 1000;

/**
 * The files the user picked in the app's dialog, the only ones a request may upload. The page cannot name any other
 * file, so a page or an AI assistant cannot send files from this computer on its own. Remembered in `file`, so saved
 * requests keep working after a restart.
 *
 * @param file           the path, or a function that gives it once the app is ready
 * @param showOpenDialog Electron's dialog.showOpenDialog, bound to the window
 */
function createChosenFiles({ file, showOpenDialog }) {
  let chosen = null;
  const location = typeof file === 'function' ? file : () => file;

  async function load() {
    if (chosen) return chosen;
    try {
      const saved = JSON.parse(await readFile(location(), 'utf8'));
      chosen = new Set(Array.isArray(saved) ? saved.filter((entry) => typeof entry === 'string') : []);
    } catch {
      chosen = new Set();
    }
    return chosen;
  }

  return {
    /** Asks for a file. Gives { path, name, sizeBytes }, or null when the user cancels. */
    async choose() {
      const { canceled, filePaths } = await showOpenDialog({ title: 'Choose a file to send', properties: ['openFile'] });
      if (canceled || filePaths.length === 0) return null;
      const picked = path.resolve(filePaths[0]);
      const files = await load();
      files.delete(picked);
      files.add(picked);
      while (files.size > MAX_REMEMBERED) files.delete(files.values().next().value);
      await writeFile(location(), JSON.stringify([...files]), 'utf8');
      const { size } = await stat(picked);
      return { path: picked, name: path.basename(picked), sizeBytes: size };
    },

    /** Throws unless every file of the request was picked in the dialog. */
    async check(definition) {
      const fields = definition?.body?.type === 'MULTIPART' ? definition.body.fields : [];
      const files = fields?.filter?.((field) => field?.file === true) ?? [];
      if (files.length === 0) return;
      const known = await load();
      for (const field of files) {
        if (typeof field.value !== 'string' || !known.has(path.resolve(field.value))) {
          throw new Error(`Choose the file of "${field.name}" again. Reqo sends only files picked in its dialog.`);
        }
      }
    },
  };
}

module.exports = { createChosenFiles };
