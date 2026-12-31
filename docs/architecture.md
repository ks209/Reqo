# Architecture

## Processes

```
React page  --IPC-->  Electron main process  --HTTP, 127.0.0.1-->  Spring Boot  -->  SQLite
(sandboxed)           (BackendManager)            (startup token)
```

The page never calls the backend itself. It uses `window.reqo`, a fixed list of operations defined in
`electron/preload.js`. The main process checks the sender, then makes the HTTP request. The backend's port and token
therefore stay out of the page, and its content security policy allows no network access.

## Backend process contract

1. Electron creates a random 256-bit token and starts the JAR with `REQO_DATA_DIR`, `REQO_AUTH_TOKEN`,
   `REQO_ENCRYPTION_KEY` and `REQO_DESKTOP_MANAGED=true` in its environment. Arguments are avoided because process listings show them.
2. Spring Boot binds to `127.0.0.1` on port 0, so the operating system picks a free port without a race.
3. When ready, it prints `REQO_READY port=<port>`. Electron then calls `/api/health`, which also queries the
   database, before reporting the backend as ready. Startup is limited to 60 seconds.
4. Every request needs the token in `X-Reqo-Token`. Anything else gets a 401.
5. Electron closes the backend's stdin to ask for a graceful shutdown, and forces it to stop after 10 seconds. If
   Electron itself dies, the operating system closes the same pipe, so the backend still exits.
6. If the backend crashes while running, it is restarted up to twice with a new token. After that the app shows the
   error and a button to start it again. A run of 60 seconds resets the count.
7. Faster starts (`electron/fast-start.js`): five seconds after the first ready start of a JAR, Electron unpacks it into
   `backend-cache` in the user data folder and records a CDS class archive there, with a start on a throwaway data
   folder that stops once Spring is ready, at low priority. Later starts use the unpacked JAR and the archive, which
   halves the start (about 5 s to 2.2 s here). A new JAR is prepared again. Java ignores an archive it cannot use, and
   until one is ready the JAR starts as before. `REQO_FAST_START=off` turns it off, as the end-to-end tests do.

## Backend

One Spring Boot application, split into packages by module. `common`, `storage`, `project`,
`collection`, `request`, `environment`, `workflow`, `execution`, `history`, `capture` and `mock` exist so far.
The `validation` and `ai` modules are pending. Modules call each other's services, never each other's repositories.

- Controllers exchange DTO records. Entities and repositories are package-private to their module.
- Errors are RFC 9457 problem JSON. Our own errors add a `code`, and validation errors add `errors` by field.
- Repository interfaces use only portable queries, so another database can replace SQLite later.

## Database

Flyway owns the schema and Hibernate validates against it. Each milestone adds a migration for the tables it uses,
up to V6 for mock servers. Never edit a migration that has shipped.

- WAL mode, foreign keys and a 5 second busy timeout are set on every connection.
- Transactions take the write lock when they begin. Otherwise, one that reads and then writes can fail at once with
  "database is locked". Keep transactions short, and never hold one open across an HTTP call.
- Timestamps are UTC epoch milliseconds.

## Sending requests

`POST /api/requests/send` takes a request as edited, saved or not, and an optional environment. A failed send is a
normal result with a code and a message, because the call to Reqo itself worked.

1. `VariableInterpolator` replaces `{{name}}`. Values may refer to other variables. Unknown names are collected and
   reported together, and nothing is sent.
2. `RequestAssembler` builds the URL, headers, credentials and body, leaving out disabled rows.
3. `HttpSender` applies one time limit to the whole exchange, including the body, and stops reading at 5 MB.

Redirects are shown, not followed, unless the request asks for it. On the way to another origin, `HttpSender` drops headers
named like credentials (`CredentialNames`), the API key's header and any header that holds a secret.

A result carries the address twice: `url` as sent, for the page, and `safeUrl`, in which `Redactor` replaced secret variables
and credentials by `***`. Only `safeUrl` is stored, in the history and in runs.

## Workflows

A workflow is a graph of steps without loops. `NodeConfig` lists the kinds of steps and their settings. It is stored as
JSON and contains data only, never code. An edge from a condition carries the branch TRUE or FALSE.

Saving accepts an unfinished workflow, because it is saved while being built. Only what can never be valid is refused: loops,
connections to missing steps and wrong branches. `WorkflowChecker` reports what is missing in each step, and every
response carries those problems. The execution engine must refuse to run a workflow that has any.

## Running workflows

`execution` runs a workflow in the background and keeps the run. `WorkflowEngine` runs one step at a time, each after the
steps it is connected to; among those that are ready, the highest on the canvas goes first. A step runs when at least one
connection into it is taken: its step ran, and after a condition the branch matches. Otherwise it is skipped. The first
step that fails ends the run.

- Variables set by steps come before those of the chosen environment. Unknown `{{names}}` fail the step. A value that a step
  set is data: `{{names}}` in it are not replaced, or a server could ask for any variable.
- Numbers are compared as numbers, so `12345678901234567890` keeps every digit. Anything else is compared as text.
- A run that goes on lives in memory, and the page asks for it every 0.4 seconds. It is stored when it ends, with response
  bodies cut at 256 KB. Steps read the whole body while it runs. Runs that were going on when Reqo closed are marked interrupted at the next start.
- No transaction stays open while a step waits for a server. Stop ends a waiting step and a request at once.
- The latest 500 runs are kept.

## History

`history` keeps each request sent through `POST /api/requests/send`, with its response, after it is sent. Failing to
keep it never fails the send. Credentials are encrypted as in saved requests, bodies are cut at 1 MB, and the latest 500
are kept.

## UI playground

The playground runs code that the user typed, so it runs it outside the page: in `preview.html`, an iframe with
`sandbox="allow-scripts"`, and served with its own content security policy that sandboxes it again. It has no origin of its
own, so it cannot reach the bridge, the page, storage or the backend. Its policy allows `unsafe-eval`, which only it has,
and pictures from https addresses, but no other network access. The page and the frame talk only by messages. Sucrase
compiles JSX inside the frame. As the frame has no origin, the app's scripts carry `Access-Control-Allow-Origin: *` and
the `app` scheme has CORS turned on.

## AI assistants

`apps/mcp` is an MCP server that an assistant such as Claude starts over stdio. It does not reach the backend: the backend's
token never leaves Electron. Instead, while the user allows it in Settings, `electron/agent-bridge.js` listens on
127.0.0.1 with a token of its own, made at each start, and writes both to `agent.json` in the user data folder, readable
by the user only. The MCP server reads the file at every call.

- The bridge runs the same handlers as the page, which check every id and argument, but only a fixed list of operations.
  Deleting projects, collections, environments and History, pairing phones and files are not on it.
- The assistant sets variables but never reads them: every value in an environment or a run is masked. In what comes back
  from sends, runs, History, mocks and the Inspector, secret values are replaced wherever they appear, and plain ones in
  addresses and messages. Values seen since the bridge started stay hidden after they are changed or removed.
- Request credentials, credential headers and parameters, cookies of responses and the pairing code are masked too. A masked
  value sent back keeps the stored one, and a secret variable stays secret. Stored credentials of a request only go to the
  address they were saved with.
- What this cannot stop: an assistant may send a request that uses `{{token}}` to any server, or test a value with a
  condition. Allow only assistants you trust, and use test credentials.
- After a change, the bridge tells the page, which reads projects, collections, workflows and History again. An open
  workflow is saved first, then shown as the assistant left it.

## Mock servers

- `mock_servers` keeps each mock's name, port and definition (routes, resources, scenarios) as JSON. What a running
  mock holds, its resources' items, its chosen scenario and its log of the latest 200 requests, stays in memory.
- `MockEngine` decides every answer and has no network code. `MockRuntime` runs one JDK `HttpServer` a mock, on
  `127.0.0.1` only, with a virtual thread a request. None runs when Reqo starts, and all stop with the backend.
- It refuses requests whose `Host` is not `127.0.0.1`, `localhost` or `[::1]` at its port, so a web page cannot
  reach it through a name of its own (DNS rebinding). CORS headers are sent only when the mock allows web pages.
- Request bodies are read up to 1 MB, a resource holds up to 10,000 items, and a delay is at most 60 seconds.
- The Playground reads a mock with `GET /api/mocks/{id}/peek`, which answers in the backend without the network.

## Network inspector

`packages/inspector` is a library for Android apps. It sends each finished call as JSON to the `capture` module.

- `CaptureListener` is a WebSocket server on a port of its own (47321, or `REQO_CAPTURE_PORT`). It can only add calls to
  `CaptureStore`: it has no access to the API, which stays on `127.0.0.1` with its own token.
- It is off whenever Reqo starts. It listens on `127.0.0.1` for USB, where `adb reverse` leads, and on every network
  interface only while Wi-Fi is chosen.
- The phone always opens the connection, but over Wi-Fi only when a computer asks. So one APK works for any number of testers.
  The app announces itself by UDP broadcast every 3 seconds, to the same port number. `PhoneFinder` lists what it hears, and
  sends the phone an invitation when the user connects to it or types its address. The phone listens on the 5 ports after it.
- Chosen phones are invited again and again, so they come back after a restart. A phone that is connected ignores that, and
  moves to another computer only when a person there asks.
- Over USB the app connects to `127.0.0.1` by itself.
- The connection always uses TLS, also over USB, because Android blocks unencrypted connections by default.
- The pairing code carries a secret that the app and all its testers share. It is never sent. Each side sends an HMAC made with
  it: first the computer, over the app's random nonce and its own TLS certificate, then the app. A computer in the middle has
  another certificate, so it cannot pass the proofs on. Broadcasts and invitations carry only a name for the code. They are
  not trusted, and they show the app's name and the phone's model to the network.
- The secret and the certificate are stored encrypted. Making a new code ends access with the old one.
- Captured calls stay in memory, at most 1,000 calls and about 40 MB. They are never logged. The list does not contain
  headers or bodies. The page asks for new calls every 0.7 seconds while it is shown.

## Secrets

Secret variables and the credential fields of a request are encrypted with AES-256-GCM before they are stored. The key
is created on first launch and kept in `credentials.key`, encrypted by the operating system for the current user
(DPAPI on Windows). Electron passes it to the backend at startup. Values are decrypted for the page when shown, hidden
until asked for. A value that cannot be decrypted is shown as missing, so the rest of the data stays usable.

Text typed into headers, parameters, URLs and bodies is not encrypted. Use a secret variable there.

## Packaging

`scripts/bundle.mjs` collects the JAR, a Java runtime made by `jlink` and the MCP server in one file in `apps/desktop/bundle`.
Electron Builder (`electron-builder.yml`) puts them beside the app, where `main.js` looks for them. `scripts/smoke.mjs`
starts the result. A Java module that the backend begins to use must be added in `bundle.mjs`; the smoke test notices.

## Interface

`features/client` holds the API client. It stays mounted, so open requests survive switching sections. A request has no
`requestId` until it is saved. Closing the window with unsaved requests is held back by `beforeunload`, and the page then
asks about all of them in one dialog before it closes the window itself.

`features/workflows` holds the workflow editor, loaded on the first visit and then kept. `editorState.js` is a reducer with
the undo history, and `autosave.js` saves within half a second of a change, one save at a time. Closing the window waits for it.

Open requests live in `requestStore.js`, outside React state, so that typing costs the same with one request open or
100,000. Components subscribe to the one request they show, and `VirtualList` creates only the rows in view. Do not add
code that walks all open requests on each change. Only the latest responses are kept.

`lib/curl-parse.js` and `lib/curl-generate.js` convert between requests and cURL commands. The generator mirrors
`RequestAssembler` in the backend, so change both together.

Colours are `light-dark()` tokens in `index.css`. The theme setting goes to Electron's `nativeTheme`, which switches both
the page and the title bar. Monaco loads on demand with only the features in `components/monaco.js`.


Components in `renderer/src/components/ui` follow shadcn/ui conventions in plain JavaScript, and `components.json`
lets its CLI add more. Colours are theme tokens in `index.css`.

## Adding an operation

1. Add the endpoint and its tests to the backend module.
2. Add a channel to `electron/ipc.js` that passes on only the fields it expects, and expose it in `preload.js`.
3. Call it through `renderer/src/services/api.js`.
