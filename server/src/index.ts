// Starts the server: the MCP endpoint at /api/mcp and the passkey endpoints under /api/webauthn.
import { createApp } from './app.ts';
import { loadConfig } from './config.ts';

const config = loadConfig();
const { app } = createApp(config);

app.listen(config.port, () => {
  console.log(`Smart Car server on http://localhost:${config.port}  (MCP: /api/mcp)`);
});
