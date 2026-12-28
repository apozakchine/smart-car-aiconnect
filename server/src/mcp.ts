// Builds an MCP server for one request (stateless Streamable HTTP) and registers the tools on it.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { callTool, inputShapes, toolInfo, type ToolDeps, type ToolName } from './tools.ts';

export function createMcpServer(visitorId: string, deps: ToolDeps): McpServer {
  const server = new McpServer({ name: 'smart-car', version: '0.1.0' });
  for (const name of Object.keys(inputShapes) as ToolName[]) {
    server.registerTool(
      name,
      { ...toolInfo[name], inputSchema: inputShapes[name] },
      // The SDK has validated `args` against the schema by now.
      async (args: Record<string, unknown>, extra: { _meta?: Record<string, unknown> }) =>
        callTool(name, args, { visitorId, meta: extra._meta }, deps),
    );
  }
  return server;
}
