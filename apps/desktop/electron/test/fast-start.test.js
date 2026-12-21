import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFastStart } from '../fast-start';

const OPTIONS = ['-Xmx384m'];

describe('fast start', () => {
  let dir;
  let jarPath;
  let cacheDir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reqo-fast-start-'));
    jarPath = path.join(dir, 'reqo-backend.jar');
    fs.writeFileSync(jarPath, 'jar');
    cacheDir = path.join(dir, 'cache');
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  /** A Java that unpacks and records as asked, ending with the given codes in turn. */
  function fakeJava(codes = [0, 0]) {
    const calls = [];
    const spawn = vi.fn((_java, args, options) => {
      calls.push({ args, env: options.env });
      const child = new EventEmitter();
      child.kill = vi.fn();
      const code = codes[calls.length - 1];
      setTimeout(() => {
        const destination = args[args.indexOf('--destination') + 1];
        if (args.includes('extract') && code === 0) {
          fs.mkdirSync(destination, { recursive: true });
          fs.writeFileSync(path.join(destination, 'reqo-backend.jar'), 'unpacked');
        }
        const archive = args.find((arg) => arg.startsWith('-XX:ArchiveClassesAtExit='));
        if (archive && code === 0) fs.writeFileSync(archive.split('=')[1], 'archive');
        child.emit('exit', code);
      }, 1);
      return child;
    });
    return { spawn, calls };
  }

  it('starts from the JAR, then from the unpacked JAR and its cache once they are ready', async () => {
    const { spawn, calls } = fakeJava();
    const fast = createFastStart({ javaPath: 'java', jarPath, cacheDir, jvmOptions: OPTIONS, spawn });
    expect(fast.launchArgs()).toEqual(['-jar', jarPath]);

    expect(await fast.prepare()).toBe(true);
    const [target] = fs.readdirSync(cacheDir);
    const folder = path.join(cacheDir, target);
    expect(calls[0].args).toEqual(['-Djarmode=tools', '-jar', jarPath, 'extract', '--destination', folder]);
    expect(calls[1].args).toEqual([
      '-Xmx384m',
      `-XX:ArchiveClassesAtExit=${path.join(folder, 'app.jsa')}`,
      '-Xlog:cds*=off',
      '-Dspring.context.exit=onRefresh',
      '-jar',
      path.join(folder, 'reqo-backend.jar'),
    ]);
    // A throwaway folder and secrets, never the user's.
    expect(calls[1].env.REQO_DATA_DIR).not.toContain(dir);
    expect(fs.existsSync(calls[1].env.REQO_DATA_DIR)).toBe(false);
    expect(fast.launchArgs()).toEqual([`-XX:SharedArchiveFile=${path.join(folder, 'app.jsa')}`, '-Xlog:cds*=off', '-jar', path.join(folder, 'reqo-backend.jar')]);

    // Once ready, nothing is done again.
    expect(await createFastStart({ javaPath: 'java', jarPath, cacheDir, jvmOptions: OPTIONS, spawn }).prepare()).toBe(true);
    expect(calls).toHaveLength(2);
  });

  it('prepares a new JAR again, and removes what the old one left', async () => {
    const { spawn } = fakeJava([0, 0, 0, 0]);
    await createFastStart({ javaPath: 'java', jarPath, cacheDir, jvmOptions: OPTIONS, spawn }).prepare();
    const [old] = fs.readdirSync(cacheDir);
    fs.writeFileSync(jarPath, 'a newer and longer jar');

    const fast = createFastStart({ javaPath: 'java', jarPath, cacheDir, jvmOptions: OPTIONS, spawn });
    expect(fast.launchArgs()).toEqual(['-jar', jarPath]);
    await fast.prepare();
    const left = fs.readdirSync(cacheDir);
    expect(left).toHaveLength(1);
    expect(left[0]).not.toBe(old);
  });

  it('keeps starting from the JAR when recording fails', async () => {
    const log = vi.fn();
    const { spawn } = fakeJava([0, 1]);
    const fast = createFastStart({ javaPath: 'java', jarPath, cacheDir, jvmOptions: OPTIONS, spawn, log });
    expect(await fast.prepare()).toBe(false);
    expect(log).toHaveBeenCalledWith('Recording the class cache failed (1).');
    expect(fs.readdirSync(cacheDir)).toEqual([]);
    expect(fast.launchArgs()).toEqual(['-jar', jarPath]);
  });

  it('stops when Reqo quits', async () => {
    const { spawn } = fakeJava([0, 0]);
    const fast = createFastStart({ javaPath: 'java', jarPath, cacheDir, jvmOptions: OPTIONS, spawn });
    fast.cancel();
    expect(await fast.prepare()).toBe(false);
    expect(spawn).not.toHaveBeenCalled();
  });
});
