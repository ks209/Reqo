<img src="apps/desktop/build/icon.svg" alt="" width="72" align="left">

# Reqo

[![CI](https://github.com/ks209/Reqo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/ks209/Reqo/actions/workflows/ci.yml)

A local-first desktop app for building, testing and simulating API workflows.

Everything stays on your computer: there is no account and no server of ours.

- **[API client](#using-the-api-client):** send requests, paste cURL, use environments with secrets, and check responses.
- **[Workflows](#building-workflows):** chain requests, take values out of responses, branch, and check the result.
- **[Mock servers](#mock-servers):** stand-ins for APIs, which keep state and switch between scenarios.
- **[Inspector](#inspecting-an-android-app):** watch the HTTPS calls of your own Android app live.
- **[UI playground](#ui-playground):** preview a React component on real or mocked data.
- **[History](#history):** every request sent and every workflow run, to look at or repeat.
- **[Claude](#using-reqo-from-claude):** let Claude build and run all this for you, without seeing your secrets.

What comes next is in [the plan](docs/plan.md).

## Installing

Download the installer for your system from [Releases](https://github.com/ks209/Reqo/releases).
You can also [build it yourself](#building-the-installers).

| System | File |
|---|---|
| Windows (x64) | `.exe` installer |
| macOS (Apple silicon or Intel) | `.dmg` |
| Linux (x64) | `.AppImage` or `.deb` |

Reqo brings its own Java, so nothing else is needed. The installers are not signed yet:

- **Windows:** if SmartScreen stops it, choose **More info**, then **Run anyway**.
- **macOS:** if it is blocked, allow it in **System Settings, Privacy & Security**.
- **Linux:** Reqo protects credentials with the desktop's keyring, such as GNOME Keyring or KWallet, which must be unlocked.

## Using the API client

The app opens on an empty request. Enter a URL and press Ctrl+Enter. No project is needed.

- **cURL:** paste a command into the URL field, or use the Import cURL button. Parts that cannot be imported, such as
  files, are listed.
- **Code:** the Code tab shows any request as cURL for Bash, Command Prompt or PowerShell 7, or as HTTPie, JavaScript
  fetch, Python requests, Java HttpClient or Kotlin OkHttp, with variables kept or filled in.
- **Compare:** after a request is sent again, the Compare tab of the response shows what changed. In History, pick
  another sent request under Compare with. Ids, times and UUIDs are left out unless you untick that.
- **Bodies:** JSON, text, forms, multipart with files of up to 50 MB in all, and GraphQL with a query and JSON
  variables. Only files picked in the app's file dialog can be sent, so a page or an AI assistant cannot send others.
- **OAuth 2.0** (client credentials or password grant) on the Auth tab: Reqo gets the access token, keeps it until it
  expires, renews it with the refresh token, and asks again once when the server answers 401.
- **Event streams** (`text/event-stream`) show as they arrive. Stop, or the time limit, keeps what came.
- **Open requests** are listed in the sidebar. Closing an unsaved one asks for a project and collection to keep it in.
  Closing the window asks about all unsaved ones in one question. Empty requests are never asked about.
- **Checks** on the Checks tab run on every response, such as "status equals 200" or "$.id exists". The result shows
  beside the status. A workflow step that sends the request fails when one of its checks fails.
- **Options** (the slider icon) follow redirects, up to 10, set a time limit of 1 to 300 seconds, and keep
  cookies: one jar for each environment, and one for each workflow run, until the app closes. On a redirect to another
  host, credentials are left out, also in headers with names such as `X-Api-Key`. While a request waits, Esc or the
  Cancel button stops it.
- **Environments** belong to a project and hold variables such as `baseUrl`. Mark tokens and passwords as secret.
  Write `{{baseUrl}}` anywhere in the URL, parameters, headers, credentials or body, or copy it with the button next to
  the variable.
  After a request works, or when you paste cURL, the app offers to move its address and credentials into one.
- **Settings** has the theme and the list of keyboard shortcuts.

## Building workflows

Open **Workflows** and create one. Click a step, press its number (1 to 7), or drag it onto the canvas. A new step goes
below the selected one and is connected to it. Select a step to change its settings, and press Esc to leave a field.

- Drag from a dot under a step to the dot on top of another to connect them. Loops are refused.
- Delete removes what is selected. Ctrl+Z and Ctrl+Y undo and redo.
- Everything is saved as you go. Steps that still need something are marked.
- **Run** (Ctrl+Enter) saves, then runs the steps in order with the environment chosen beside it. Each step's outcome
  shows on the canvas, and the panel below lists what every step sent, received, checked and set. A failed step ends the
  run, and Stop ends it at once.
- **Run options** (the slider icon beside Run): keep going after a failure, so the steps that do not depend on it
  still run; reset the project's running mock servers first; and a seed for made-up values.
- **Repeat** a run up to 1000 times, or give it **data**: CSV with a header line, or a JSON array of objects, typed or
  loaded from a file. It runs once for each row, with the row's columns as `{{variables}}` over the environment's. Every
  iteration runs even when one fails, and small squares show each one. Passed iterations keep their responses' headers
  but not their bodies, except the last. The data stays in memory until the app closes.
- **Save a report** (the download icon on a finished run, in the editor or History) as JUnit XML for a CI tool, or as
  an HTML page to share.
- **Made-up values** work anywhere variables do: `{{$randomEmail}}`, `{{$randomFirstName}}`, `{{$randomLastName}}`,
  `{{$randomFullName}}`, `{{$randomUserName}}`, `{{$randomPhone}}`, `{{$randomInt}}` (0 to 1000), `{{$randomString}}`,
  `{{$randomBoolean}}`, `{{$uuid}}`, `{{$timestamp}}` and `{{$isoTimestamp}}`. Each use gives a new one. With a seed,
  a run makes the same ones every time, apart from the times.
- **Checks** compare with equals, contains and their opposites, more or less than, exists or not, a regular
  expression, a JSON type, a length (characters, items or fields), or a JSON Schema. The schema check covers type,
  enum, const, required, properties, additionalProperties, items, the min and max limits, pattern, allOf, anyOf and
  oneOf; other keywords such as format and $ref are ignored.

## Importing and sharing

- **OpenAPI, Swagger and Postman.** The import icon above Collections reads an OpenAPI 3 or Swagger 2 file (JSON or
  YAML), a Postman v2.0 or v2.1 collection, or a Postman environment. OpenAPI gives a collection for each tag, `{{baseUrl}}`
  and the credentials as variables of a new environment, bodies from the examples or made up from the schemas, and a
  check for the first success status. Postman top-level folders become collections and credentials are inherited as in
  Postman. Scripts are left out, since Reqo runs none, and files to upload must be chosen again. What was left out is
  listed after the import.
- **Projects as files.** On Projects, the folder icon on a row writes the project as plain JSON files, to keep in git
  or share: `reqo.json`, then one file for each request (in a folder for each collection), environment, workflow and
  mock server. Passwords, tokens, keys, credential headers and secret variables are written empty unless they are
  `{{variables}}`. Exporting again to the same folder replaces Reqo's files and removes those of deleted requests, and
  leaves other files alone. **Open from files** makes a new project from such a folder. Secret variables that are
  empty there take the values they have in your project of the same name, so after a `git pull` each person opens the
  folder again and keeps their own secrets.

## Running workflows in CI

The backend runs a project folder's workflows on its own, with no app and no open port, and exits with 1 when one
fails. It needs Java 21 and `reqo-backend.jar`, which each release has beside the installers.

```
java -jar reqo-backend.jar run api-tests --env CI --junit reports/reqo.xml
```

- `--env` picks the environment. Secret variables are empty in a folder, so give them as `REQO_VAR_<name>` environment
  variables, such as `REQO_VAR_token` from your CI's secrets, or with `--var name=value`.
- `--workflow NAME` runs only that workflow, and can be given more than once. Otherwise every workflow runs.
- `--data FILE`, `--iterations N`, `--seed N` and `--keep-going` work as in the app's Run options.
- `--junit FILE` writes one JUnit report for all of them, and `--html FILE` a page to read.

In GitHub Actions:

```yaml
- uses: actions/setup-java@v5
  with: { distribution: temurin, java-version: 21 }
- run: gh release download --repo ks209/Reqo --pattern reqo-backend.jar
  env: { GH_TOKEN: ${{ github.token }} }
- run: java -jar reqo-backend.jar run api-tests --env CI --junit reqo.xml
  env: { REQO_VAR_token: ${{ secrets.API_TOKEN }} }
```

## History

**History** keeps every request sent from the API client with its response, the latest 500, and every run of the
project's workflows, the latest 500. Search and filter them, open a sent request again in the API client, or run a
workflow again. Credentials are stored encrypted, as in saved requests, and secrets in addresses are kept as `***`.
Responses are kept as they came, on this computer.

## Mock servers

**Mock Servers** runs stand-ins for APIs on this computer. Each listens on `127.0.0.1` at its own port, only after you
press **Start** (Ctrl+Enter), and answers from any change at once.

- A **route**, such as `GET /users/:id`, answers with a status, headers, a body and a delay. The body can use
  `{{path.id}}`, `{{query.page}}`, `{{header.name}}`, `{{body.field}}`, `{{uuid}}` and `{{now}}`.
- A **resource**, such as `/users`, is a list that you can GET, POST, PUT, PATCH and DELETE, which keeps the changes
  until you **reset** it or stop the mock.
- A **scenario**, such as "Server down", gives routes other answers. Switch it while the mock runs.
- Start one from an example, from a collection (answering as History last saw), or from the Inspector's calls with
  **Make a mock server…**. The requests that reach it are listed below it.
- Web pages may call it only when **Let web pages call it (CORS)** is on.

## UI playground

**Playground** shows a React component that you write next to its live preview. It gets JSON as `data`: a sample, your
own, a response from History, or what a mock server answers. Start from a table, cards or a detail view. JSX works, and `react` is the only import.
The preview runs in a sandbox with no access to the app, its data or the network, except pictures from https addresses.

## Using Reqo from Claude

Claude can use Reqo for you: build requests and workflows, send and run them, and read what came back. Open
**Settings**, turn on **Let AI assistants use Reqo**, and copy the command for Claude Code or the settings for Claude
Desktop shown there. Claude can set variables but never sees their values, also not in History, and credentials are
never shown to it. See [the MCP server's README](apps/mcp/README.md).

## Getting around

- **Ctrl+P** goes to any saved request, workflow, project or section by typing part of its name.
- Reqo opens on the section it was left on. Settings lists every keyboard shortcut.

## Inspecting an Android app

Open **Inspector** and press **Start capture**. Each phone pairs once, by scanning the QR code shown there, and its
app's calls then appear as they happen, HTTPS included. Paired phones in the same network also appear in a list, to
connect by a click, and USB works too. Testers need only the app's debug APK: nothing secret goes into the app.

- Filter by text, by outcome (2xx to 5xx, failed) and by app. Up and down move through the calls.
- Show the calls as a list, or as a tree by host and endpoint, where ids in paths are grouped as `{id}`.
- **Pause** freezes the list while capture goes on, to read without it moving. **Clear** (Ctrl+K) empties it.
- **Open as request** puts a call into the API client to edit or send it, and **Save request** keeps it in a collection.
- Copy a call's URL, response body, cURL command, or Kotlin code for OkHttp or Retrofit, and export the calls shown as
  a HAR file, with or without credentials. Without, values named like credentials are left out of headers, addresses
  and bodies. Look through a file before you share it: a secret under an ordinary name stays.
- Images the app receives are shown, up to 256 KB each. This needs version 0.5.0 of the library; earlier versions send
  no image data, and their images are described instead.
- **Rules** make the app answer calls itself with a made-up response, fail them (time out, no connection,
  connection reset), wait before them, or slow the network down, for calls that match a method and part of the URL.
  Start one from a call with **Change on the phone**, which also has **Replay on the phone**: the app makes the call
  again through its own client, with its cookies and network. Calls a rule changed are marked, such as *Mocked 503*.
  Apps forget the rules once capture stops or Reqo closes. Rules and replays need version 0.5.0 of the library and
  OkHttp; they do not apply to Volley.
- **Connect over USB** runs `adb reverse` for every phone and emulator on USB, and **Pair over USB** also opens the
  pairing screen on them, so the tester only taps Pair. Reqo looks for adb where Android Studio puts it
  (`ANDROID_HOME`, `ANDROID_SDK_ROOT` or the usual SDK folder), then on the PATH.

Apps add the library with one dependency from JitPack, `com.github.ks209:Reqo`, for every build type. It works with
OkHttp, Retrofit and Volley. WebSockets opened with `Reqo.newWebSocket(client, request, listener)` show their messages
as they come, and gRPC channels with `.intercept(ReqoGrpc.interceptor("My app", BuildConfig.DEBUG))` show each call
with its messages (as JSON when the app has protobuf's JSON printer), metadata and status, which is also shown as the
matching HTTP status, such as 404 for NOT_FOUND. Both need version 0.5.0 of the library.
Captured calls are kept in memory only, the latest 1,000. See [the library's README](packages/inspector/README.md).

## Limits of the API client

Not supported yet: file uploads, compressed responses that you request with `Accept-Encoding`, and setting headers
the HTTP client controls, such as `Host`. Responses are cut off at 5 MB, and only the
latest 30 stay in memory. Requests that are not saved are gone once the app closes.

## Where data lives

Reqo keeps its data in `%APPDATA%\Reqo` on Windows, `~/Library/Application Support/Reqo` on macOS and `~/.config/Reqo` on
Linux. In it, `data` holds `reqo.db` and `logs/backend.log`. Uninstalling leaves it there.
Beside it, `credentials.key` unlocks saved secrets. It works only for the user who created it, so a copy of
the folder on another computer opens without the secrets.
Set `REQO_USER_DATA_DIR` to use another folder during development.

## Development

### Requirements

- **Java 21 JDK.** The scripts look in `REQO_JAVA_HOME`, `JAVA_HOME` and the usual install folders, and also
  accept the JDK bundled with IntelliJ IDEA. A different default Java on your PATH does not matter.
- **Node.js.** Node 24 or newer is recommended. With an older version, use `npm run setup` rather than
  `npm install`: it installs with the Node version pinned in `package.json`, which the other scripts then use.
- Maven is not required. The wrapper in `apps/backend` supplies it.

### Commands

Run these from the repository root.

| Command | What it does |
|---|---|
| `npm run setup` | Installs npm dependencies. |
| `npm run doctor` | Checks Node, the JDK, the npm packages and adb, and says how to fix what is missing. |
| `npm run build` | Builds the backend JAR and the renderer. |
| `npm start` | Runs the app from those builds. |
| `npm run dev` | Runs the app with hot reload for the renderer. Builds the backend JAR first when it is missing or older than the Java code. |
| `npm test` | Runs the backend, Electron, React, MCP server and inspector tests. |
| `npm run mcp` | Runs the MCP server, as Claude would. Reqo must be open, with AI assistants allowed in Settings. |
| `npm run build:inspector` | Builds the Android library and puts it in your local Maven repository, to try changes before a release. |
| `npm run inspector:sample -- "<pairing code>"` | Runs a sample app, to try the inspector without a phone. |
| `npm run dist` | Builds the installer for the system it runs on, in `apps/desktop/release`. |
| `npm run smoke` | Starts the packaged app once, with a throwaway data folder, and checks that it works. |
| `npm run test:e2e` | Builds everything, then drives the real app. Windows open while it runs. |
| `npm run test:e2e:only` | The same, without building first, after a build you already made. |

### Building the installers

`npm run dist` builds the installer for the system it runs on, with a Java runtime made for that system, and
`npm run smoke` then starts the packaged app once. The Installers workflow does both on every system. It runs for changes
to the packaging and by hand from the Actions tab. A tag such as `app-v0.1.0` also publishes the installers as a release.

### Tests

`npm test` runs every suite except the end-to-end tests. GitHub runs the suites on Windows, macOS and Linux for each push,
and the end-to-end tests on Windows.

### Running only the backend

To run `ReqoApplication` from an IDE, set these environment variables in its run configuration. The backend
refuses to start without them.

| Variable | Value |
|---|---|
| `REQO_DATA_DIR` | A folder for test data, such as `C:\temp\reqo` |
| `REQO_AUTH_TOKEN` | Any text of 32 characters or more. Send it in the `X-Reqo-Token` header. |
| `REQO_ENCRYPTION_KEY` | 32 random bytes in Base64. Keep the same value to keep reading saved secrets. |
| `SERVER_PORT` | Optional, such as `8080`. Otherwise the port is random and appears in the log. |

### Layout

| Path | Contents |
|---|---|
| `apps/backend` | Spring Boot application |
| `apps/desktop/electron` | Main process, backend process manager and preload |
| `apps/desktop/renderer` | React interface |
| `apps/desktop/e2e` | End-to-end tests |
| `apps/desktop/build` | The logo and app icons |
| `apps/mcp` | MCP server, for Claude and other AI assistants |
| `packages/inspector` | The Android inspector library, its sample app and its tests |
| `.github/workflows` | Tests on every push, and the installers |
| `scripts` | Build and run helpers |

See [docs/architecture.md](docs/architecture.md) for how the parts fit together and why.
