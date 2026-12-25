# Reqo Inspector

Shows the HTTP and HTTPS calls of your own Android app in Reqo. It is an OkHttp interceptor, so it also covers
Retrofit, and a Volley stack, and it sees plain data even when the app pins certificates. Android 5 and newer, OkHttp 4
and 5, Volley 1.1 and newer.

| Folder | What it is |
|---|---|
| `okhttp` | The library, an Android library (AAR). One dependency for every build type: it captures only in debug builds |
| `sample` | A small app for this computer, to try the inspector without a phone |
| `volley-stubs` | Volley's API, only to build the library against. Never shipped |

## Use it in an app

The library is served by [JitPack](https://jitpack.io/#ks209/Reqo), built from this repository's tags.

1. In the app's `settings.gradle.kts`, add JitPack to the repositories:

   ```kotlin
   dependencyResolutionManagement {
       repositories {
           google()
           mavenCentral()
           maven("https://jitpack.io")
       }
   }
   ```

2. In the app module's `build.gradle.kts`, add the one dependency. No separate release version is needed:

   ```kotlin
   dependencies {
       implementation("com.github.ks209:Reqo:v0.4.0")
   }
   ```

3. Add the interceptor to the OkHttpClient, after any others, so that it sees what they add. Retrofit uses the same
   client:

   ```kotlin
   OkHttpClient.Builder()
       .addInterceptor(Reqo.interceptor("My app", BuildConfig.DEBUG))
       .build()
   ```

That is all: no code or secret goes into the app. When the last argument is false, as in release builds, the interceptor
passes every call on untouched and opens no connection. Android Gradle Plugin 8 generates `BuildConfig` only with
`buildFeatures { buildConfig = true }`. Without it, leave the argument out: the library then captures only when the app
is debuggable, which it checks once the app has started, so build the client in `Application.onCreate` or later.

### Apps that use Volley

Give the request queue Reqo's stack. It wraps Volley's own `HurlStack`, so cookies, certificates and timeouts work as
before:

```kotlin
Volley.newRequestQueue(context, ReqoVolley.stack("My app", BuildConfig.DEBUG))
```

An app that builds its own stack passes it in: `ReqoVolley.stack("My app", myStack, BuildConfig.DEBUG)`. Reqo connects
with OkHttp, so the app needs OkHttp as well, `com.squareup.okhttp3:okhttp`, if it has none yet. Apps that use both
Volley and OkHttp share one connection, named by the first of them to start.

Not captured: calls with Android's `HttpURLConnection` outside Volley, such as Spring's `RestTemplate`.

### WebSockets

Open the socket through Reqo, with the client that has Reqo's interceptor. Reqo then shows each message as it is sent
or received, and how the socket ended. The listener gets the same socket, so messages sent from there are shown too:

```kotlin
val socket = Reqo.newWebSocket(client, request, listener)
```

Without the interceptor, as in release builds, it is `client.newWebSocket(request, listener)`.

### Apps that use gRPC

Add Reqo's interceptor to the channel. Each call is shown with its messages, as JSON when the app has protobuf's JSON
printer (`com.google.protobuf:protobuf-java-util`) and as text otherwise, its metadata and its status. The status is
also shown as the HTTP status that means the same, such as 404 for NOT_FOUND:

```kotlin
ManagedChannelBuilder.forTarget("api.example.com:443").intercept(ReqoGrpc.interceptor("My app", BuildConfig.DEBUG))
```

The app needs gRPC itself, `io.grpc:grpc-api`, which every gRPC app has. Binary metadata, ending in `-bin`, is left out.

### Notes

The library adds a small screen to the app's manifest, for the pairing link. It opens only for that link, and closes
at once in release builds.

To try a change to the library before it is released, run `npm run build:inspector` in the Reqo folder, add
`mavenLocal()` to the repositories, and use `implementation("com.reqo:inspector-okhttp:0.4.0@aar")` instead.

## Pair a phone

Build the **debug** APK once, and give testers that APK. A release APK captures nothing. Each tester, once per phone:

1. Opens **Inspector** in Reqo, ticks **Wi-Fi** and presses **Start capture**. A QR code appears.
2. Scans it with the phone's camera and opens the link. The app asks whether to send its calls to that computer: **Pair**.

From then on the app connects by itself whenever capture is on there: the link carries the computer's addresses. A phone
can be paired with up to 5 computers, and sends to one at a time: the one it found first, or one where someone presses
**Connect** beside it.

- If the camera app does not offer to open the link, scan it with Google Lens, or connect the phone over USB and run the
  command under **The camera does not open the link?** in Reqo.
- **Unpair every phone**, under **For developers** in Reqo, makes every earlier pairing with that computer useless.
  Phones that should still send to it scan the new QR code.
- Clearing the app's data, or reinstalling it, forgets every pairing on that phone.

## Try it without a phone

Start capture, open **For developers**, and copy the command for the sample app. It looks like this:

```
npm run inspector:sample -- "reqo:1:…"
```

Apps that cannot scan a QR code can pass such a code to `Reqo.interceptor(appName, pairingCode, enabled)` instead.
Whoever has the code can see the calls, so keep it out of version control.

## Wi-Fi

- Some guest and office networks keep devices apart. Use USB there. If only broadcasts are blocked, the phone is not listed,
  but it still connects to the addresses it was paired at, and typing its IP address works too.
- The phone connects to port 47321 of the computer.
- Windows must treat the network as private, and allow Java through its firewall.
- An app that targets Android 17 (API 37) or newer needs the local network permission. Declare it in the debug manifest and
  ask for it at runtime. Apps that target an older version must not ask for it:

```xml
<uses-permission android:name="android.permission.ACCESS_LOCAL_NETWORK" />
```

## How it behaves

- Bodies are copied while the app sends and reads them, never ahead of it. Streaming and large downloads work as before.
- A call appears once the app has read or closed its response.
- Only the first 256 KB of a body are shown. Binary and compressed bodies are not shown.
- Without Reqo the app works as usual. The library keeps the latest calls, up to 4 million characters, and tries to
  connect again, at most every 10 seconds.
- It uses only classes that Android 5 has. The build checks that.

- While Reqo is connected, it can make the app answer, slow down or fail calls, or make a call again, as Rules in the
  Inspector say. The app forgets the rules once Reqo is gone. This works for OkHttp, not for Volley or gRPC.

Not captured: traffic that uses neither OkHttp, Volley nor gRPC, such as WebView, and the messages of WebSockets that
are not opened through `Reqo.newWebSocket`.

## Release a new version

1. Change the version in the four `pom.xml` files and in `VERSION` in
   `apps/desktop/renderer/src/features/inspector/ConnectPanel.jsx`.
2. Commit, then tag and push: `git tag v0.5.0 && git push origin v0.5.0`.
3. Open `https://jitpack.io/#ks209/Reqo` and press **Get it** beside the tag. JitPack builds it with
   `jitpack.yml`, and the build log is linked there. The first app that asks for the tag also starts the build.
