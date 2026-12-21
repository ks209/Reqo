# Plan

Milestones are built one at a time, and each starts when the owner says so. The next one is milestone 5.

| Milestone | Contents | Status |
| --- | --- | --- |
| 1 | Desktop foundation | Built |
| 2 | API client | Built |
| 3 | Visual workflow builder, and the mobile network inspector | Built. The inspector is not tried on an Android device yet |
| 4 | Execution engine and history | Built |
| 5 | Stateful mock servers | Next |
| 6 | AI integration | Partly built: the MCP server |
| 7 | UI playground | Built, without mock APIs, which need milestone 5 |
| 8 | Release | Partly built: the Android library is released on JitPack |

Still open from milestone 3: trying the inspector on a real phone. See milestone 3, part B.

## Milestone 1: desktop foundation

Built. Electron starts the Spring Boot backend on `127.0.0.1` with a random port and token, and stops it with the app.

## Milestone 2: API client

Built. Quick tests, cURL in and out, collections in projects, environments with secrets, and the response viewer.

## Milestone 3, part A: visual workflow builder

Built, as described in the original brief.

## Milestone 3, part B: mobile network inspector

Shows the HTTP and HTTPS calls of your own Android app in Reqo, without a proxy or certificates to install.

**Built:**

- An Android library (AAR) on JitPack, `com.github.ks209:Reqo`. One dependency for every build type: release builds
  pass calls through and open no connection. It covers OkHttp, so Retrofit too, and Volley with `ReqoVolley.stack`.
- Pairing by QR code. The library has a small pairing screen that asks before it pairs, and keeps up to 5 computers. No
  code or secret goes into the app, so one debug APK works for any number of testers.
- USB with `adb reverse`, and Wi-Fi, where Reqo lists the phones nearby or connects by the phone's IP address.
- On the desktop: a live list, also as a tree by endpoint, with filters, pausing and keyboard navigation. A call can be
  opened, copied as cURL or saved as a request. The calls shown can be saved as a collection or as a workflow that sends
  them again, and exported as HAR with or without credentials.

**Security:** as decided at the start, and described in the architecture document. The API stays on `127.0.0.1`.
Capture has its own listener, which is off by default. Both sides prove that they are paired over TLS. Captured calls stay
in memory, and credentials are hidden until shown.

**Still to check on a phone or emulator:** that a sample app's calls show up over USB and over Wi-Fi, QR pairing, an app
that pins certificates, the app working the same when Reqo is closed, and a release build capturing nothing. All of it
is tested on the desktop only, with a Java app standing in for the phone. This needs the Android SDK and a device.

**Later:** Ktor, WebView, WebSocket messages, and iOS with a `URLProtocol` hook.

## Milestone 4: execution engine and history

Built. Workflows run in the backend, step by step, and each run is kept with what every step did. Requests sent from
the API client are kept with their responses. Both are shown in History.

**Later:** running steps that do not depend on each other at the same time.

## Milestone 5: stateful mock servers

Next. From the original brief: dynamic endpoints, resource state, scenario simulation, and a reset. The section is
in the app already, marked "Not built yet".

A mock server should run in the backend, on `127.0.0.1` unless the user chooses otherwise, and start only on request.
Captured calls and saved requests are a good start for its endpoints.

## Milestone 6: AI integration

The original brief asks for workflows generated from plain language, and checked before they are used.

**Built, beyond the brief:** an MCP server, so Claude and other assistants can build, send and run what people do in
Reqo, while the user allows it in Settings, without seeing secrets. An assistant can already build a workflow from a
sentence this way, and Reqo checks it like any other.

**Still planned:** asking for a workflow inside Reqo, and showing what an assistant changes before it is saved. Generated
workflows stay data: Reqo never runs code that an assistant wrote. An assistant could also read a run as it goes.

## Milestone 7: UI playground

A first version is built: a React component written beside its live preview, fed with a sample, your own JSON or a
response from History.

**Still planned:** feeding it from a mock API, once milestone 5 exists, saving several playgrounds, and sharing them.

## Milestone 8: release

**Built:** the Android library is released on JitPack from this repository's tags.

**Still planned:** packaging the desktop app with Electron Builder, a Windows installer, exporting and importing
projects, the user documentation, and the test runs to go with a release.
