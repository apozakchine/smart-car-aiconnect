// The Express app: CORS, the visitor cookie, the passkey endpoints and the MCP endpoint.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { MemoryApprovalTokenStore } from '@tensorpass/aiconnect/approval-token';
import { CarFleet } from './carState.ts';
import { loadConfig, type Config } from './config.ts';
import { createMcpServer } from './mcp.ts';
import { ChallengeStore, CredentialStore, IdempotencyStore } from './stores.ts';
import type { ToolDeps, ToolResult } from './tools.ts';
import { newVisitorId, PasskeyError, PasskeyService } from './webauthn.ts';

const COOKIE = 'car_visitor';

const cookieOf = (req: Request, name: string): string | undefined =>
  req.headers.cookie
    ?.split(';')
    .map((part) => part.trim().split('='))
    .find(([key]) => key === name)?.[1];

declare module 'express-serve-static-core' {
  interface Request {
    visitorId: string;
  }
}

export interface AppHandle {
  app: express.Express;
  deps: ToolDeps;
  passkeys: PasskeyService;
}

/**
 * The folder with the built web app, when there is one: STATIC_DIR, then ./public next to src (a deploy bundle),
 * then ../web/dist (a checkout after `npm run build`). In development nothing is found and Vite serves the page.
 */
export function findStaticDir(env: NodeJS.ProcessEnv = process.env): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [env.STATIC_DIR, path.resolve(here, '../public'), path.resolve(here, '../../web/dist')];
  for (const dir of candidates) {
    if (dir && fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

export interface AppOptions {
  /** The built web app to serve, or null for none. Left out: looked up with findStaticDir. */
  staticDir?: string | null;
}

export function createApp(
  config: Config = loadConfig(),
  clock: () => number = Date.now,
  options: AppOptions = {},
): AppHandle {
  const approvalStore = new MemoryApprovalTokenStore({ now: clock });
  const deps: ToolDeps = {
    fleet: new CarFleet(clock),
    approvalKey: config.approvalKey,
    approvalStore,
    idempotency: new IdempotencyStore<ToolResult>(clock),
    now: clock,
  };
  const passkeys = new PasskeyService(config, new CredentialStore(), new ChallengeStore(clock), clock);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '256kb' }));

  // CORS as AI Connect asks for it: POST with the headers the preflight names, and mcp-session-id exposed.
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    if (origin && req.path.startsWith('/api/')) {
      if (!config.allowedOrigins.includes(origin)) {
        res.status(403).json({ error: 'Origin not allowed' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Expose-Headers', 'mcp-session-id');
    }
    if (req.method === 'OPTIONS') {
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        req.headers['access-control-request-headers'] ?? 'content-type, mcp-session-id, mcp-method, mcp-name',
      );
      res.setHeader('Access-Control-Max-Age', '600');
      res.status(204).end();
      return;
    }
    next();
  });

  // iOS reads this file to let the app's web view use passkeys of this site (Associated Domains, webcredentials).
  app.get('/.well-known/apple-app-site-association', (_req, res) => {
    if (!config.appleAppId) {
      res.status(404).json({ error: 'Set APPLE_APP_ID (TEAMID.bundle.id) to publish this file.' });
      return;
    }
    res.type('application/json').json({ webcredentials: { apps: [config.appleAppId] } });
  });

  // The visitor is whoever holds the cookie. A real site would use its own login here.
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    let id = cookieOf(req, COOKIE);
    if (!id || !/^[0-9a-f]{32}$/.test(id)) {
      id = newVisitorId();
      const secure = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
      res.append('Set-Cookie', `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`);
    }
    req.visitorId = id;
    next();
  });

  // The iOS app may pass the visitor id it keeps (?visitor=<32 hex>), so the same person keeps the same car and chat
  // history in the app's web view. This is demo identity, not authentication: a real site would use its own login.
  app.get('/api/session', (req, res) => {
    const wanted = typeof req.query.visitor === 'string' ? req.query.visitor : '';
    if (/^[0-9a-f]{32}$/.test(wanted) && wanted !== req.visitorId) {
      req.visitorId = wanted;
      const secure = req.protocol === 'https' || req.headers['x-forwarded-proto'] === 'https';
      res.append('Set-Cookie', `${COOKIE}=${wanted}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`);
    }
    res.json({ visitorId: req.visitorId, hasPasskey: passkeys.hasPasskey(req.visitorId) });
  });

  // A read only view for the page's status panel. The assistant reads the same data through get_vehicle_telemetry.
  app.get('/api/car', (req, res) => {
    res.json(deps.fleet.telemetry(req.visitorId));
  });

  const guard = (handler: (req: Request, res: Response) => Promise<void>) => (req: Request, res: Response) => {
    handler(req, res).catch((error: unknown) => {
      if (error instanceof PasskeyError) {
        res.status(error.status).json({ error: error.message });
        return;
      }
      console.error(error);
      res.status(400).json({ error: 'The request could not be processed.' });
    });
  };

  const callOf = (body: unknown) => {
    const call = (body as { call?: { name?: unknown; arguments?: unknown } } | undefined)?.call;
    if (typeof call?.name !== 'string' || typeof call.arguments !== 'object' || call.arguments === null) {
      throw new PasskeyError(400, 'Send { call: { name, arguments } }.');
    }
    return { name: call.name, arguments: call.arguments as Record<string, unknown> };
  };

  app.post('/api/webauthn/register/options', guard(async (req, res) => {
    res.json(await passkeys.registrationOptions(req.visitorId));
  }));
  app.post('/api/webauthn/register/verify', guard(async (req, res) => {
    await passkeys.verifyRegistration(req.visitorId, req.body.response);
    res.json({ ok: true });
  }));
  app.post('/api/webauthn/challenge', guard(async (req, res) => {
    res.json(await passkeys.authenticationOptions(req.visitorId, callOf(req.body)));
  }));
  app.post('/api/webauthn/verify', guard(async (req, res) => {
    const approvalToken = await passkeys.approve(req.visitorId, req.body.response, callOf(req.body));
    res.json({ approvalToken });
  }));

  // Stateless Streamable HTTP: a new server and transport for each request.
  app.post('/api/mcp', async (req, res) => {
    const server = createMcpServer(req.visitorId, deps);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void server.close();
    });
    try {
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
    } catch (error) {
      console.error(error);
      if (!res.headersSent) {
        res.status(500).json({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null });
      }
    }
  });
  const notAllowed = (_req: Request, res: Response) => {
    res.status(405).json({ jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed.' }, id: null });
  };
  app.get('/api/mcp', notAllowed);
  app.delete('/api/mcp', notAllowed);

  // The built web app, so one Node process can serve the page and the API (a Plesk or Passenger host).
  const staticDir = options.staticDir === undefined ? findStaticDir() : options.staticDir;
  if (staticDir) {
    // dotfiles: 'allow' so /.well-known/tensorpass-site.txt (the site key line) is served.
    app.use(express.static(staticDir, { dotfiles: 'allow' }));
    app.use((req: Request, res: Response, next: NextFunction) => {
      const isPage = req.method === 'GET' && !req.path.startsWith('/api/') && !req.path.startsWith('/.well-known/');
      if (isPage) res.sendFile(path.join(staticDir, 'index.html'));
      else next();
    });
  }

  return { app, deps, passkeys };
}
