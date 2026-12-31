# Reqo MCP server

Lets an AI assistant such as Claude use the Reqo that runs on this computer, through the
[Model Context Protocol](https://modelcontextprotocol.io). Claude can then read and change projects, collections, saved
requests, environments and workflows, send requests, run workflows, and read History and the calls the Inspector captured.

## Connecting Claude

1. In Reqo, open **Settings** and turn on **Let AI assistants use Reqo**. Settings then shows both commands below with
   the right path, ready to copy.
2. Connect Claude, once. It needs Node.js 20 or newer.
   - **Claude Code:** `claude mcp add reqo -- node "<repository>/apps/mcp/server.mjs"`
   - **Claude Desktop:** in Settings, Developer, Edit Config, add the server and restart Claude:
     ```json
     { "mcpServers": { "reqo": { "command": "node", "args": ["<repository>/apps/mcp/server.mjs"] } } }
     ```
3. Ask Claude, for example: "List my Reqo projects", or "Make a workflow in Shop that logs in, checks the status is 200,
   and lists the orders, then run it against Local".

Reqo must be open. Claude does what it is asked at once, and Reqo shows each change as it happens.

## What Claude can and cannot do

| Tools | |
|---|---|
| `list_projects`, `create_project` | Projects |
| `list_collections`, `create_collection` | Collections |
| `list_requests`, `get_request`, `save_request`, `delete_request`, `send_request` | Saved requests, and sending any request |
| `list_environments`, `save_environment` | Environments and their variables |
| `list_workflows`, `get_workflow`, `save_workflow`, `delete_workflow` | Workflows, step by step |
| `run_workflow`, `get_run`, `list_runs`, `stop_run` | Runs. `run_workflow` waits for the end and tells what each step did |
| `list_mocks`, `get_mock`, `save_mock`, `run_mock`, `get_mock_activity` | Mock servers: their routes, resources and scenarios, starting and stopping them, and what reached them |
| `list_history`, `get_history_entry` | Sent requests and their responses |
| `list_captured_calls`, `get_captured_call` | The Inspector's captured calls |

- **Values stay in Reqo.** Claude can set variables but never read them: every value shows as `••••••••`, also in History and
  runs. So do credentials of requests (tokens, passwords, API keys) and headers such as `Authorization` and `Cookie`. When
  Claude sends that back, the stored value is kept, and it only goes to the address it was saved with. A saved request can be sent by its id, so its credentials are used without
  being shown. The Inspector's pairing code is not shown either.
- **What this cannot stop:** Claude may use a variable, such as `{{token}}`, in a request to any server. Allow only assistants
  you trust, and use test credentials.
- **Not offered:** deleting projects, collections, environments, mock servers or History, the Inspector's pairing and phones, and
  files.
- Turning the setting off ends access at once. Reqo makes a new token at every start.

## How it works

While the setting is on, Reqo listens on `127.0.0.1`, on a free port, for calls that carry a token it made. It writes
both to `agent.json` in its data folder (`%APPDATA%\Reqo` on Windows, `~/Library/Application Support/Reqo` on macOS,
`~/.config/Reqo` on Linux) and deletes the file when it stops. This server reads that file at every call, so it keeps
working when Reqo restarts. `REQO_AGENT_FILE` names another file, which the tests use.

`npm test` runs its tests against the real bridge, with a fake backend.
