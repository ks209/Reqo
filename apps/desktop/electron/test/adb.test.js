import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { connectOverUsb, findAdb, parseDevices } from '../adb.js';

const DEVICES = `List of devices attached
R58M12ABC      device usb:1-1 product:o1s model:Pixel_7 device:panther transport_id:3
emulator-5554  device product:sdk_gphone64 model:sdk_gphone64_x86_64 device:emu64x transport_id:1
ZY22           unauthorized usb:1-2 transport_id:4
`;
const LINK = 'reqo://pair?c=reqo%3A1%3A47321%3Asecret&n=DESK%20PC';

describe('adb', () => {
  it('finds adb where Android Studio puts it, or on the PATH', () => {
    const sdk = path.join('C:', 'Users', 'me', 'AppData', 'Local', 'Android', 'Sdk');
    const adb = path.join(sdk, 'platform-tools', 'adb.exe');
    expect(findAdb({ LOCALAPPDATA: path.join('C:', 'Users', 'me', 'AppData', 'Local') }, 'win32', (file) => file === adb)).toBe(adb);
    expect(findAdb({ ANDROID_HOME: '/sdk' }, 'linux', (file) => file === path.join('/sdk', 'platform-tools', 'adb'))).toBe(path.join('/sdk', 'platform-tools', 'adb'));
    expect(findAdb({}, 'linux', () => false)).toBe('adb');
  });

  it('reads the device list', () => {
    expect(parseDevices(DEVICES)).toEqual([
      { serial: 'R58M12ABC', state: 'device', name: 'Pixel 7' },
      { serial: 'emulator-5554', state: 'device', name: 'sdk gphone64 x86 64' },
      { serial: 'ZY22', state: 'unauthorized', name: 'ZY22' },
    ]);
  });

  it('forwards the port and opens the pairing link on every ready device, with fixed arguments', async () => {
    const run = vi.fn(async (adb, args) => (args[0] === 'devices' ? DEVICES : ''));
    const results = await connectOverUsb({ port: 47321, pairingLink: LINK }, run, 'adb');
    expect(results.map(({ name, connected, problem }) => [name, connected, problem])).toEqual([
      ['Pixel 7', true, null],
      ['sdk gphone64 x86 64', true, null],
      ['ZY22', false, 'Allow USB debugging on the phone, then try again.'],
    ]);
    expect(run).toHaveBeenCalledWith('adb', ['-s', 'R58M12ABC', 'reverse', 'tcp:47321', 'tcp:47321']);
    expect(run).toHaveBeenCalledWith('adb', ['-s', 'emulator-5554', 'shell', `am start -a android.intent.action.VIEW -d '${LINK}'`]);
    expect(run).not.toHaveBeenCalledWith('adb', expect.arrayContaining(['ZY22']));
  });

  it('refuses links that could end the quote, and says when nothing is connected', async () => {
    const run = vi.fn(async () => 'List of devices attached\n\n');
    await expect(connectOverUsb({ port: 47321, pairingLink: "reqo://pair?c=x'; reboot; '" }, run, 'adb')).rejects.toThrow('not valid');
    await expect(connectOverUsb({ port: 0, pairingLink: null }, run, 'adb')).rejects.toThrow('Turn capture on first.');
    await expect(connectOverUsb({ port: 47321, pairingLink: null }, run, 'adb')).rejects.toThrow('No phone or emulator was found.');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
