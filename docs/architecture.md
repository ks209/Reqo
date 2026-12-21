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
