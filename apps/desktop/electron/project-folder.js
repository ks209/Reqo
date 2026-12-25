const fs = require('node:fs/promises');
const path = require('node:path');

/** The folders a project's files go in. Only .json files in these are read, or removed when stale. */
const MANAGED = ['collections', 'environments', 'workflows', 'mocks'];
const MAX_FILES = 5000;
const MAX_PROJECT_BYTES = 50 * 1024 * 1024;
const MAX_API_BYTES = 20 * 1024 * 1024;
const RELATIVE = /^[a-z0-9][a-z0-9._-]*(\/[a-z0-9][a-z0-9._-]*){0,2}$/;

/** A path of a project file inside `root`. Refuses anything that could leave it. */
function inside(root, relative) {
  if (typeof relative !== 'string' || !RELATIVE.test(relative) || relative.split('/').includes('..')) {
    throw new Error(`The file name ${relative} is not allowed.`);
  }
  const full = path.resolve(root, ...relative.split('/'));
  if (!full.startsWith(path.resolve(root) + path.sep)) throw new Error(`The file name ${relative} is not allowed.`);
  return full;
}

async function entries(folder) {
  try {
    return await fs.readdir(folder, { withFileTypes: true });
  } catch (cause) {
    if (cause.code === 'ENOENT') return [];
    throw cause;
  }
}

/** Whether the folder holds a project Reqo wrote, so its files may be replaced. */
async function isProjectFolder(folder) {
  try {
    const about = JSON.parse(await fs.readFile(path.join(folder, 'reqo.json'), 'utf8'));
    return about?.format === 'reqo-project';
  } catch {
    return false;
  }
}

function slug(name) {
  const value = String(name ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return value || 'project';
}

/**
 * Writes the files into `folder` when it is empty or holds this kind of project already, and otherwise into a new
 * folder inside it named after the project. Files Reqo wrote before that are no longer in the project are removed, so
 * renames and deletions show in git. Gives the folder written to.
 */
async function writeProject(folder, files, name) {
  if (!Array.isArray(files) || files.length > MAX_FILES || !files.some((file) => file?.path === 'reqo.json')) {
    throw new Error('The project files are not valid.');
  }
  let target = folder;
  const present = await entries(folder);
  if (present.length > 0 && !(await isProjectFolder(folder))) {
    for (let number = 1; ; number++) {
      target = path.join(folder, number === 1 ? slug(name) : `${slug(name)}-${number}`);
      if ((await entries(target)).length === 0 || (await isProjectFolder(target))) break;
    }
  }
  const written = new Set();
  for (const file of files) {
    const full = inside(target, file.path);
    if (typeof file.content !== 'string') throw new Error('The project files are not valid.');
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, file.content, 'utf8');
    written.add(full);
  }
  for (const managed of MANAGED) {
    await removeStale(path.join(target, managed), written, 0);
  }
  return target;
}

async function removeStale(folder, keep, depth) {
  for (const entry of await entries(folder)) {
    const full = path.join(folder, entry.name);
    if (entry.isDirectory() && depth === 0) {
      await removeStale(full, keep, depth + 1);
      if ((await entries(full)).length === 0) await fs.rmdir(full);
    } else if (entry.isFile() && entry.name.endsWith('.json') && !keep.has(full)) {
      await fs.rm(full);
    }
  }
}

/** Reads a project folder: reqo.json, and the .json files in its folders. Links are not followed. */
async function readProject(folder) {
  if (!(await isProjectFolder(folder))) {
    throw new Error('Choose a folder exported from Reqo. It has a reqo.json file.');
  }
  const files = [{ path: 'reqo.json', content: await fs.readFile(path.join(folder, 'reqo.json'), 'utf8') }];
  let bytes = files[0].content.length;
  const add = async (relative) => {
    const full = path.join(folder, ...relative.split('/'));
    const stat = await fs.lstat(full);
    if (!stat.isFile()) return;
    bytes += stat.size;
    if (files.length >= MAX_FILES || bytes > MAX_PROJECT_BYTES) {
      throw new Error('The project is too large: use at most 5000 files and 50 MB.');
    }
    files.push({ path: relative, content: await fs.readFile(full, 'utf8') });
  };
  for (const managed of MANAGED) {
    for (const entry of await entries(path.join(folder, managed))) {
      if (entry.isFile() && entry.name.endsWith('.json')) {
        await add(`${managed}/${entry.name}`);
      } else if (entry.isDirectory() && managed === 'collections') {
        for (const inner of await entries(path.join(folder, managed, entry.name))) {
          if (inner.isFile() && inner.name.endsWith('.json')) await add(`${managed}/${entry.name}/${inner.name}`);
        }
      }
    }
  }
  return files;
}

/** Reads an OpenAPI or Postman file of at most 20 MB. */
async function readApiFile(file) {
  const stat = await fs.stat(file);
  if (stat.size > MAX_API_BYTES) throw new Error('Use a file of 20 MB or less.');
  return { name: path.basename(file), text: await fs.readFile(file, 'utf8') };
}

/** The folder and file pickers around the functions above. The page never names a path itself. */
function createTransfer({ showOpenDialog }) {
  const pick = async (options) => {
    const { canceled, filePaths } = await showOpenDialog(options);
    return canceled || !filePaths?.length ? null : filePaths[0];
  };
  return {
    async exportProject(files, name) {
      const folder = await pick({
        title: 'Choose a folder for the project files',
        buttonLabel: 'Export here',
        properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
      });
      return folder ? writeProject(folder, files, name) : null;
    },
    async importProject() {
      const folder = await pick({ title: 'Open a project folder', buttonLabel: 'Open', properties: ['openDirectory'] });
      return folder ? readProject(folder) : null;
    },
    async readApiFile() {
      const file = await pick({
        title: 'Import an OpenAPI or Postman file',
        buttonLabel: 'Import',
        properties: ['openFile'],
        filters: [{ name: 'OpenAPI, Swagger or Postman', extensions: ['json', 'yaml', 'yml'] }],
      });
      return file ? readApiFile(file) : null;
    },
  };
}

module.exports = { createTransfer, writeProject, readProject, readApiFile };
