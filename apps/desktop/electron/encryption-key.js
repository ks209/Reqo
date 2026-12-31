const { randomBytes } = require('node:crypto');
const { mkdir, readFile, writeFile } = require('node:fs/promises');
const path = require('node:path');

/**
 * Gives the Base64 key that protects stored credentials, creating it on first use. The file holds the key
 * encrypted by the operating system for the current user (DPAPI on Windows, Keychain on macOS, the keyring on Linux), never the key itself.
 */
async function loadEncryptionKey(file, safeStorage) {
  if (!(await safeStorage.isAsyncEncryptionAvailable())) {
    throw new Error('The credential store of the operating system is not available, so credentials cannot be protected.' +
        (process.platform === 'linux' ? ' Install and unlock a keyring, such as GNOME Keyring or KWallet.' : ''));
  }
  let encrypted;
  try {
    encrypted = await readFile(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const key = randomBytes(32).toString('base64');
    await mkdir(path.dirname(file), { recursive: true });
    // "wx" refuses to replace a key, which would make every stored credential unreadable.
    await writeFile(file, await safeStorage.encryptStringAsync(key), { flag: 'wx' });
    return key;
  }
  try {
    return (await safeStorage.decryptStringAsync(encrypted)).result;
  } catch {
    throw new Error(
      `The key that protects saved credentials cannot be read. It only works for the user of this computer who created it. ` +
        `To continue without the saved credentials, rename ${file} and start again.`,
    );
  }
}

module.exports = { loadEncryptionKey };
