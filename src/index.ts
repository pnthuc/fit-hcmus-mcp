#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { type FitMoodleConfig, loadConfig } from './config.js';
import { FitMoodleClient } from './moodle-client.js';
import { registerAssignmentTools } from './tools/assignments.js';
import { registerAuthTools } from './tools/auth.js';
import { registerCalendarTools } from './tools/calendar.js';
import { registerCourseTools } from './tools/courses.js';
import { registerForumTools } from './tools/forums.js';
import { registerGradeTools } from './tools/grades.js';
import { registerMiscTools } from './tools/misc.js';

export function createFitHcmusMcpServer(customConfig?: Partial<FitMoodleConfig>): {
  server: McpServer;
  client: FitMoodleClient;
} {
  const baseConfig = loadConfig();
  const mergedConfig: FitMoodleConfig = {
    ...baseConfig,
    ...customConfig,
  };

  const client = new FitMoodleClient(mergedConfig);

  const server = new McpServer({
    name: 'fit-hcmus-moodle',
    version: '1.1.1',
  });

  registerAuthTools(server, client);
  registerCourseTools(server, client);
  registerAssignmentTools(server, client);
  registerCalendarTools(server, client);
  registerGradeTools(server, client);
  registerForumTools(server, client);
  registerMiscTools(server, client);

  return { server, client };
}

async function main(): Promise<void> {
  const { server } = createFitHcmusMcpServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(
    '[fit-hcmus-mcp] MCP server started on stdio for https://courses.fit.hcmus.edu.vn'
  );
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[fit-hcmus-mcp] Fatal startup error:', err);
    process.exit(1);
  });
}
