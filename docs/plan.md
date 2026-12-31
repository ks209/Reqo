# Plan

Milestones are built one at a time, and each starts when the owner says so. The next one is for the owner to choose.

| Milestone | Contents | Status |
| --- | --- | --- |
| 1 | Desktop foundation | Built |
| 2 | API client | Built |
| 3 | Visual workflow builder, and the mobile network inspector | Built, and tried on a real phone |
| 4 | Execution engine and history | Built |
| 5 | Stateful mock servers | Built |
| 6 | AI integration | Partly built: the MCP server |
| 7 | UI playground | Built, with data from mock servers |
| 8 | Release | Partly built: the Android library is released on JitPack |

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

**Tried on a real phone** by the owner, and it works. The automated tests run on the desktop, with a Java app standing in
for the phone.

**Later:** Ktor, WebView, WebSocket messages, and iOS with a `URLProtocol` hook.

## Milestone 4: execution engine and history

Built. Workflows run in the backend, step by step, and each run is kept with what every step did. Requests sent from
the API client are kept with their responses. Both are shown in History.

**Later:** running steps that do not depend on each other at the same time.

## Milestone 5: stateful mock servers

Built. A project's mock servers stand in for APIs that are not ready or not reachable.

- **Dynamic endpoints:** routes such as `GET /users/:id`, with `*` for the rest of a path, that answer with a status,
  headers, a body and a delay. The body fills in `{{path.id}}`, `{{query.page}}`, `{{header.name}}`,
  `{{body.field}}`, `{{uuid}}` and `{{now}}` from the request. It is text, never code.
- **Resource state:** a resource such as `/users` is a list that answers GET, POST, PUT, PATCH and DELETE like a real
  API, and keeps what is changed while the mock runs. A query such as `?name=Ada` filters it.
- **Scenarios:** each route can answer differently in a scenario, such as "Server down", and the scenario is switched
  while the mock runs.
- **Reset:** puts the resources back to their starting items. Stopping does too.
- A mock starts only on request, on `127.0.0.1` with a port of its own, and a change answers at once. It answers only
  to the names `127.0.0.1` and `localhost`, and lets web pages read it only when CORS is turned on.
- Made from the Inspector's captured calls, from a collection with the answers it last had in History, or from an
  example. The Playground and Claude can use mocks too.

**Later:** listening on the local network, so a phone can call a mock; matching on headers or a body; recording a real
API while passing calls through; and import from OpenAPI.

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

**Built since:** data from what a project's mock servers answer, read through the backend.

**Still planned:** saving several playgrounds, and sharing them.

## Milestone 8: release

**Built:** the Android library is released on JitPack from this repository's tags.

**Built since:** installers for Windows, macOS and Linux with Electron Builder, and tests on every push.

**Still planned:** signing the installers, automatic updates, exporting and importing
projects, the user documentation, and the test runs to go with a release.
