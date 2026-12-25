const { execFile } = require('node:child_process');
const { existsSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Reqo's pairing links, which go to a phone's shell quoted, so they may hold nothing that ends the quote. */
const PAIRING_LINK = /^reqo:\/\/pair\?[A-Za-z0-9%._~=&-]+$/;

/** Where Android Studio puts adb, then whatever the PATH has. */
function findAdb(env = process.env, platform = process.platform, exists = existsSync) {
  const name = platform === 'win32' ? 'adb.exe' : 'adb';
  const homes = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT];
  if (platform === 'win32' && env.LOCALAPPDATA) homes.push(path.join(env.LOCALAPPDATA, 'Android', 'Sdk'));
  if (platform === 'darwin') homes.push(path.join(os.homedir(), 'Library', 'Android', 'sdk'));
  if (platform === 'linux') homes.push(path.join(os.homedir(), 'Android', 'Sdk'));
  for (const home of homes.filter(Boolean)) {
    const candidate = path.join(home, 'platform-tools', name);
    if (exists(candidate)) return candidate;
  }
  return name;
}

/** Runs adb with fixed arguments, without a shell. */
function runAdb(adb, args) {
  return new Promise((resolve, reject) => {
    execFile(adb, args, { timeout: 15_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error) {
        reject(
          error.code === 'ENOENT'
            ? new Error('adb was not found. Install Android Studio, or the Android SDK platform tools, then try again.')
            : new Error((stderr || error.message).trim().split('\n')[0]),
        );
      } else {
        resolve(stdout);
      }
    });
  });
}

/** The lines of `adb devices -l`: [{ serial, state, name }]. */
function parseDevices(text) {
  return text
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [serial, state, ...details] = line.split(/\s+/);
      const model = details.find((detail) => detail.startsWith('model:'))?.slice(6).replaceAll('_', ' ');
      return { serial, state, name: model || (serial.startsWith('emulator-') ? 'Emulator' : serial) };
    });
}

/**
 * Connects every phone and emulator on USB to capture: forwards the capture port with `adb reverse`, then opens the
 * pairing link on each, so the person only taps Pair. Gives [{ name, serial, connected, problem }].
 */
async function connectOverUsb({ port, pairingLink }, run = runAdb, adb = findAdb()) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Turn capture on first.');
  if (pairingLink != null && !PAIRING_LINK.test(pairingLink)) throw new Error('The pairing link is not valid.');
  const devices = parseDevices(await run(adb, ['devices', '-l']));
  if (devices.length === 0) {
    throw new Error('No phone or emulator was found. Connect one with USB debugging on, or start an emulator.');
  }
  const results = [];
  for (const device of devices) {
    if (device.state !== 'device') {
      results.push({
        ...device,
        connected: false,
        problem: device.state === 'unauthorized' ? 'Allow USB debugging on the phone, then try again.' : `It is ${device.state}.`,
      });
      continue;
    }
    try {
      await run(adb, ['-s', device.serial, 'reverse', `tcp:${port}`, `tcp:${port}`]);
      if (pairingLink) {
        await run(adb, ['-s', device.serial, 'shell', `am start -a android.intent.action.VIEW -d '${pairingLink}'`]);
      }
      results.push({ ...device, connected: true, problem: null });
    } catch (error) {
      results.push({ ...device, connected: false, problem: error.message });
    }
  }
  return results;
}

module.exports = { connectOverUsb, findAdb, parseDevices };
