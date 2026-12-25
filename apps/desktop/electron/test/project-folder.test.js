import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTransfer, readProject, writeProject } from '../project-folder.js';

const ABOUT = { path: 'reqo.json', content: '{"format":"reqo-project","version":1,"name":"Shop"}\n' };
const file = (relative, content = '{}\n') => ({ path: relative, content });

describe('project folders', () => {
  let root;
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'reqo-project-'));
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  it('writes into an empty folder, then replaces its own files and removes stale ones', async () => {
    expect(await writeProject(root, [ABOUT, file('collections/api/collection.json'), file('collections/api/old.json'), file('mocks/m.json')], 'Shop')).toBe(root);
    await writeFile(path.join(root, 'notes.txt'), 'mine');
    await writeFile(path.join(root, 'collections', 'api', 'README.md'), 'mine too');

    expect(await writeProject(root, [ABOUT, file('collections/api/collection.json'), file('collections/api/new.json', '{"a":1}\n')], 'Shop')).toBe(root);
    expect((await readdir(path.join(root, 'collections', 'api'))).sort()).toEqual(['README.md', 'collection.json', 'new.json']);
    expect(await readdir(path.join(root, 'mocks'))).toEqual([]);
    expect(await readFile(path.join(root, 'notes.txt'), 'utf8')).toBe('mine');

    const files = await readProject(root);
    expect(files.map(({ path: relative }) => relative).sort()).toEqual(['collections/api/collection.json', 'collections/api/new.json', 'reqo.json']);
  });

  it('writes into a new folder inside one that holds other things', async () => {
    await writeFile(path.join(root, 'other.txt'), 'x');
    const target = await writeProject(root, [ABOUT], 'Shop Ü');
    expect(target).toBe(path.join(root, 'shop-u'));
    await mkdir(path.join(root, 'taken'));
    await writeFile(path.join(root, 'taken', 'a.txt'), 'x');
    expect(await writeProject(root, [ABOUT], 'Taken')).toBe(path.join(root, 'taken-2'));
  });

  it('refuses paths that leave the folder, and folders that are not projects', async () => {
    await expect(writeProject(root, [ABOUT, file('../escape.json')], 'Shop')).rejects.toThrow('not allowed');
    await expect(writeProject(root, [ABOUT, file('collections/a/b/c.json')], 'Shop')).rejects.toThrow('not allowed');
    await expect(writeProject(root, [file('collections/a.json')], 'Shop')).rejects.toThrow('not valid');
    await expect(readProject(path.join(root, 'nothing'))).rejects.toThrow('It has a reqo.json file.');
  });

  it('asks for the folder or file each time, and does nothing when cancelled', async () => {
    const showOpenDialog = vi.fn(async () => ({ canceled: true, filePaths: [] }));
    const transfer = createTransfer({ showOpenDialog });
    expect(await transfer.exportProject([ABOUT], 'Shop')).toBeNull();
    expect(await transfer.importProject()).toBeNull();
    expect(await transfer.readApiFile()).toBeNull();
    await writeFile(path.join(root, 'api.yaml'), 'openapi: 3.0.0');
    showOpenDialog.mockResolvedValueOnce({ canceled: false, filePaths: [path.join(root, 'api.yaml')] });
    expect(await transfer.readApiFile()).toEqual({ name: 'api.yaml', text: 'openapi: 3.0.0' });
    expect(showOpenDialog).toHaveBeenLastCalledWith(expect.objectContaining({ properties: ['openFile'] }));
  });
});
