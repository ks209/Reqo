import { Smartphone, Usb } from 'lucide-react';
import { useState } from 'react';
import { CopyButton } from '@/components/CopyButton';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { api } from '@/services/api';
import { QrCode } from './QrCode';

const VERSION = 'v0.4.0';
const REPOSITORY = `maven("https://jitpack.io")`;
const LIBRARY = `implementation("com.github.ks209:Reqo:${VERSION}")`;

/**
 * Runs adb for every phone and emulator on USB, and says how each went. With `pair`, it also opens the pairing screen
 * there, so the person only taps Pair.
 */
function UsbSetup({ label, pair = false }) {
  const [state, setState] = useState({ busy: false, devices: null, error: null });
  const run = async () => {
    setState({ busy: true, devices: null, error: null });
    try {
      setState({ busy: false, devices: await api.capture.connectUsb(pair), error: null });
    } catch (cause) {
      setState({ busy: false, devices: null, error: cause.message });
    }
  };
  return (
    <div className="space-y-1.5">
      <Button variant="outline" disabled={state.busy} onClick={run}>
        <Usb /> {state.busy ? 'Connecting…' : label}
      </Button>
      {state.error && (
        <p role="alert" className="text-destructive">
          {state.error}
        </p>
      )}
      {state.devices && (
        <ul aria-label={`${label}: result`} className="space-y-0.5">
          {state.devices.map((device) => (
            <li key={device.serial} className={device.connected ? 'text-success' : 'text-destructive'}>
              {device.name}: {device.connected ? (pair ? 'Tap Pair on it.' : 'Connected. Open the app.') : device.problem}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Pairs and connects apps on phones. Capture must be on, as there is no pairing link otherwise.
 *
 * @param capture what useCapture returns
 */
export function ConnectPanel({ capture }) {
  const { wifi, port, pairingCode, pairingLink, phones } = capture.state;
  return (
    <div className="space-y-7">
      <Section title="Phones">
        {phones.length > 0 && (
          <ul aria-label="Phones" className="divide-y rounded-md border">
            {phones.map((phone) => (
              <PhoneRow key={phone.id} phone={phone} capture={capture} />
            ))}
          </ul>
        )}
        {wifi ? (
          <>
            {phones.length === 0 && (
              <p className="text-muted-foreground">Open the app on a phone in the same network. It appears here by itself.</p>
            )}
            <OneField
              label="Phone's IP address"
              placeholder="Or type the phone's IP address"
              action="Connect"
              onSubmit={capture.connectAddress}
              done={(address) => `Asked ${address}. It connects as soon as the app is open there.`}
            />
          </>
        ) : (
          <>
            <p className="text-muted-foreground">
              Tick Wi-Fi above to connect without a cable. Over USB, or with an emulator, connect here, or run the command,
              then open the app:
            </p>
            <UsbSetup label="Connect over USB" />
            <Code name="the command" code={`adb reverse tcp:${port} tcp:${port}`} />
          </>
        )}
      </Section>

      <Section title="Pair a phone">
        <div className="flex items-start gap-4">
          <QrCode text={pairingLink} label="QR code to pair a phone" />
          <div className="space-y-2 text-muted-foreground">
            <p>
              Scan it with the phone&apos;s camera, open the link, and tap Pair. The debug build of the app then sends its calls
              here whenever capture is on.
            </p>
            <p>Each phone pairs once, and can be paired with several computers.</p>
            {!wifi && <p>Tick Wi-Fi above first, unless the phone is connected over USB.</p>}
          </div>
        </div>
        <details>
          <summary className="cursor-pointer text-muted-foreground">The camera does not open the link?</summary>
          <div className="mt-2 space-y-2 text-muted-foreground">
            <p>Scan it with Google Lens, or connect the phone over USB or start an emulator, and pair it here:</p>
            <UsbSetup label="Pair over USB" pair />
            <p>Or run:</p>
            <Code name="the pairing command" code={`adb shell "am start -a android.intent.action.VIEW -d '${pairingLink}'"`} />
          </div>
        </details>
      </Section>

      <details className="group">
        <summary className="cursor-pointer font-medium">For developers: add Reqo to an app, once</summary>
        <div className="mt-3 space-y-3 text-muted-foreground">
          <p>
            Add JitPack to the repositories in the app&apos;s <code>settings.gradle.kts</code>:
          </p>
          <Code name="the repository" code={REPOSITORY} />
          <p>Add the library, one dependency for every build type:</p>
          <Code name="the dependency" code={LIBRARY} />
          <p>
            Then add this to the OkHttpClient, after any other interceptor. Retrofit uses the same client. With{' '}
            <code>BuildConfig.DEBUG</code>, release builds capture nothing and open no connection.
          </p>
          <Code name="the interceptor" code={`.addInterceptor(Reqo.interceptor("My app", BuildConfig.DEBUG))`} />
          <p>Apps that use Volley give its request queue Reqo&apos;s stack instead:</p>
          <Code
            name="the Volley stack"
            code={`Volley.newRequestQueue(context, ReqoVolley.stack("My app", BuildConfig.DEBUG))`}
          />
          <p>To see a WebSocket's messages, open it through Reqo, with the same client:</p>
          <Code name="the WebSocket line" code={`val socket = Reqo.newWebSocket(client, request, listener)`} />
          <p>For gRPC, add Reqo's interceptor to the channel:</p>
          <Code name="the gRPC interceptor" code={`.intercept(ReqoGrpc.interceptor("My app", BuildConfig.DEBUG))`} />
          <p>
            Nothing secret goes into the app: give testers the debug APK, and each pairs their phone with the QR code. Apps
            that target Android 17 also need the ACCESS_LOCAL_NETWORK permission for Wi-Fi.
          </p>
          <p>To try it without a phone, run the sample app in the Reqo folder:</p>
          <Code name="the sample app command" code={`npm run inspector:sample -- "${pairingCode}"`} />
          <p>
            Should a phone no longer send its calls here?
            <Button variant="ghost" className="ml-1 h-7 px-2" onClick={capture.resetPairing}>
              Unpair every phone
            </Button>
          </p>
        </div>
      </details>
    </div>
  );
}

function PhoneRow({ phone: { id, name, address, connected }, capture }) {
  return (
    <li className="flex h-10 items-center gap-2.5 pr-1.5 pl-3">
      <Smartphone className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 truncate">{name}</span>
      <span className="text-xs text-muted-foreground">{address ?? 'USB'}</span>
      <span className="flex-1" />
      {connected && <span className="text-xs text-success">Connected</span>}
      {!connected && (
        <Button variant="outline" className="h-7 px-2.5" aria-label={`Connect ${name}`} onClick={() => capture.connectPhone(id)}>
          Connect
        </Button>
      )}
      {connected && address && (
        <Button variant="ghost" className="h-7 px-2" aria-label={`Disconnect ${name}`} onClick={() => capture.disconnectPhone(id)}>
          Disconnect
        </Button>
      )}
    </li>
  );
}

/** @param done gives the text to show after it worked */
function OneField({ label, placeholder, action, onSubmit, done }) {
  const [value, setValue] = useState('');
  const [message, setMessage] = useState(null);
  const submit = async (event) => {
    event.preventDefault();
    setMessage(null);
    if (await onSubmit(value.trim())) {
      setMessage(done?.(value.trim()));
      setValue('');
    }
  };
  return (
    <form onSubmit={submit} className="space-y-1.5">
      <div className="flex gap-2">
        <Input aria-label={label} placeholder={placeholder} value={value} onChange={(event) => setValue(event.target.value)} />
        <Button type="submit" variant="outline" disabled={!value.trim()}>
          {action}
        </Button>
      </div>
      {message && (
        <p role="status" className="text-muted-foreground">
          {message}
        </p>
      )}
    </form>
  );
}

function Section({ title, children }) {
  return (
    <section aria-label={title} className="space-y-2.5">
      <h3 className="font-medium">{title}</h3>
      {children}
    </section>
  );
}

function Code({ name, code }) {
  return (
    <div className="flex items-start gap-1 rounded-md border bg-field py-1 pr-1 pl-3 text-foreground">
      <pre className="min-w-0 flex-1 py-1 font-mono text-xs break-all whitespace-pre-wrap select-text">{code}</pre>
      <CopyButton text={code} name={name} />
    </div>
  );
}
