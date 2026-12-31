# Security

Reqo runs on your computer only. It has no server, no account and no telemetry. The installed app asks GitHub once
at each start whether a newer release is out, which Settings turns off; nothing about you or your projects is sent. This page collects what protects it,
what it cannot protect against, and how to report a problem. The details are in [docs/architecture.md](docs/architecture.md).

## Reporting a problem

Open a [private security advisory](https://github.com/ks209/Reqo/security/advisories/new) on GitHub rather than an
issue. Say what you did, what happened, and the version (Settings, or the installer's name).
Please wait for a fix before you publish it.

## What protects Reqo

| Part | Protection |
| --- | --- |
| Page | Sandboxed, with `contextIsolation` on and `nodeIntegration` off. It reaches the rest only through a fixed list of operations in `electron/preload.js`, and the main process checks every sender and argument. Its content security policy allows no network access. |
| Backend | Listens on `127.0.0.1` only, on a port the system picks at each start. Every call needs a 256-bit token made at each start, passed in the environment rather than in arguments, which process listings show. |
| Requests | Sent by the backend, never by the page. Credentials are dropped on a redirect to another origin, and never go from https to http. |
| Secrets | Secret variables and request credentials are encrypted with AES-256-GCM. The key is kept encrypted by the system for the current user (DPAPI on Windows, Keychain on macOS, the keyring on Linux). History and runs keep addresses with secrets replaced by `***`. |
| Workflows | Data only. No step runs code, `eval` or shell commands. |
| UI playground | Runs typed code in an iframe without an origin, with its own content security policy, so it cannot reach the app, its storage or the backend. |
| AI assistants | Off until allowed in Settings. The MCP server reaches a separate bridge on `127.0.0.1` with its own token, and only a fixed list of operations. Assistants set variables but never read them, and stored credentials only go to the address they were saved with. |
| Mock servers | Listen on `127.0.0.1` only, and refuse other `Host` names, which stops DNS rebinding. CORS only when a mock allows web pages. |
| Phone inspector | Off at every start. Always TLS. Pairing proves both sides with an HMAC over a shared secret that is never sent, bound to the computer's certificate, so a computer in the middle cannot pass. Captured calls stay in memory and are never logged. |
| Updates | Only a link to the release page on GitHub. Reqo downloads and installs nothing itself. |
| Exports | Project folders and HAR files leave secret values out. A HAR file without credentials also cleans addresses and bodies of values named like credentials. |

## What it cannot protect against

- **Software running as you.** Anything that runs as your user can read Reqo's data folder and ask the system for its key.
- **Text outside secret fields.** Values typed straight into headers, parameters, URLs and bodies are stored as typed.
  Use a secret variable there.
- **AI assistants you allow.** An assistant can send a request that uses `{{token}}` to any server. Allow only
  assistants you trust, and use test credentials.
- **Secrets under ordinary names.** Exports find credentials by their names. Look through a file before you share it.
- **Wi-Fi capture on an untrusted network.** The connection is encrypted and paired, but the phone's model and the
  app's name are broadcast. Use USB on networks you do not trust.

## Checks

CI runs every test on Windows, macOS and Linux on each push, and `npm audit` for the packages Reqo ships.
Dependabot proposes updates for npm, Maven and GitHub Actions every week.
