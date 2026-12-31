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

There is no public release yet. The installers are kept with each run of the
[Installers workflow](https://github.com/ks209/Reqo/actions/workflows/installers.yml): open the latest one that passed and
download yours under **Artifacts**. That needs a GitHub account. You can also [build it yourself](#building-the-installers).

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

- **cURL:** paste a command into the URL field, or use the Import cURL button. The cURL tab shows any request as a
  command for Bash, Command Prompt or PowerShell 7. Parts that cannot be imported, such as files, are listed.
- **Open requests** are listed in the sidebar. Closing an unsaved one asks for a project and collection to keep it in.
  Closing the window asks about all unsaved ones in one question. Empty requests are never asked about.
- **Checks** on the Checks tab run on every response, such as "status equals 200" or "$.id exists". The result shows
  beside the status. A workflow step that sends the request fails when one of its checks fails.
- **Options** (the slider icon) turn on following redirects, up to 10, and set a time limit of 1 to 300 seconds. On a
  redirect to another host, credentials are left out, also in headers with names such as `X-Api-Key`. While a request
  waits, Esc or the Cancel button stops it.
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
- Copy a call's URL, response body or cURL command, and export the calls shown as a HAR file, with or without credentials.
  Without, values named like credentials are left out of headers, addresses and bodies. Look through a file before you
  share it: a secret under an ordinary name stays.

Apps add the library with one dependency from JitPack, `com.github.ks209:Reqo`, for every build type. It works with
OkHttp, Retrofit and Volley.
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
| `npm run build` | Builds the backend JAR and the renderer. |
| `npm start` | Runs the app from those builds. |
| `npm run dev` | Runs the app with hot reload for the renderer. Needs the JAR: run `npm run build:backend` first, and again after changing Java code. |
| `npm test` | Runs the backend, Electron, React, MCP server and inspector tests. |
| `npm run mcp` | Runs the MCP server, as Claude would. Reqo must be open, with AI assistants allowed in Settings. |
| `npm run build:inspector` | Builds the Android library and puts it in your local Maven repository, to try changes before a release. |
| `npm run inspector:sample -- "<pairing code>"` | Runs a sample app, to try the inspector without a phone. |
| `npm run dist` | Builds the installer for the system it runs on, in `apps/desktop/release`. |
| `npm run smoke` | Starts the packaged app once, with a throwaway data folder, and checks that it works. |
| `npm run test:e2e` | Builds everything, then drives the real app. Windows open while it runs. |

### Building the installers

`npm run dist` builds the installer for the system it runs on, with a Java runtime made for that system, and
`npm run smoke` then starts the packaged app once. The Installers workflow does both on every system. It runs for version
tags and changes to the packaging, and by hand from the Actions tab.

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
| `packages` | The Android inspector library, and places reserved for shared code |
| `.github/workflows` | Tests on every push, and the installers |
| `scripts` | Build and run helpers |

See [docs/architecture.md](docs/architecture.md) for how the parts fit together and why.
