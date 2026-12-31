#!/usr/bin/env node
// Reqo's MCP server. An AI assistant such as Claude starts it, and it uses the Reqo that runs on this computer.
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createClient } from './connection.mjs';
import { asText, defineTools } from './tools.mjs';

export function createServer(call = createClient()) {
  const server = new McpServer(
    { name: 'reqo', version: '0.1.0' },
    {
      instructions:
        'Reqo is an API testing app on this computer. Use these tools to read and change its projects, requests, ' +
        'environments and workflows, send requests, run workflows and read what its Inspector captured from phones. ' +
        'Start with list_projects. Changes show in Reqo at once. Use {{variables}} for credentials. You can set variables, but their values are never shown.',
    },
  );
  for (const tool of defineTools(call)) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: tool.input,
        annotations: { readOnlyHint: tool.readOnly === true, destructiveHint: tool.destructive === true, openWorldHint: false },
      },
      async (args) => {
        try {
          return { content: [{ type: 'text', text: asText(await tool.run(args)) }] };
        } catch (error) {
          return { content: [{ type: 'text', text: error.message }], isError: true };
        }
      },
    );
  }
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await createServer().connect(new StdioServerTransport());
}
