// End to end over HTTP: a real MCP client, CORS, and the passkey flow with a software authenticator.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { after, before, test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { createApp } from './app.ts';
import type { Config } from './config.ts';
import { SoftAuthenticator } from './softAuthenticator.ts';
import { APPROVAL_TOKEN_META, IDEMPOTENCY_KEY_META } from './tools.ts';

const ORIGIN = 'http://localhost:5173';
const config: Config = {
  port: 0,
  rpID: 'localhost',
  rpName: 'Test',
  webauthnOrigins: [ORIGIN],
  allowedOrigins: [ORIGIN],
  approvalKey: randomBytes(32),
};

const REMOTE = process.env.TEST_BASE_URL;
const inProcessOnly = { skip: REMOTE ? 'needs the in-process Node app' : false };
let base = '';
let close: () => Promise<void>;

before(async () => {
  if (REMOTE) {
    base = REMOTE;
    close = async () => undefined;
    return;
  }
  const { app } = createApp(config);
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((resolve) => server.close(() => resolve()));
});
after(() => close());

/** A visitor: the cookie the server gave, with helpers for the JSON endpoints and the MCP client. */
async function visitor() {
  const first = await fetch(`${base}/api/session`);
  const cookie = (first.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
  const post = async (path: string, body: unknown) => {
    const response = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify(body),
    });
    return { status: response.status, json: (await response.json()) as Record<string, any> };
  };
  const client = new Client({ name: 'test', version: '0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/api/mcp`), { requestInit: { headers: { cookie } } }));
  const authenticator = new SoftAuthenticator('localhost', ORIGIN);

  const register = async () => {
    const options = await post('/api/webauthn/register/options', {});
    return post('/api/webauthn/register/verify', { response: authenticator.register(options.json.challenge) });
  };
  const approve = async (name: string, args: Record<string, unknown>) => {
    const options = await post('/api/webauthn/challenge', { call: { name, arguments: args } });
    if (options.status !== 200) return options;
    return post('/api/webauthn/verify', { response: authenticator.assert(options.json.challenge), call: { name, arguments: args } });
  };
  const call = (name: string, args: Record<string, unknown>, meta?: Record<string, unknown>) =>
    client.callTool({ name, arguments: args, ...(meta ? { _meta: meta } : {}) });
  const text = (result: any): Record<string, any> => JSON.parse(result.content[0].text);
  return { client, cookie, register, approve, call, text, post };
}

test('lists four tools and marks telemetry read only', async () => {
  const v = await visitor();
  const { tools } = await v.client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), ['get_vehicle_telemetry', 'set_climate_control', 'start_engine', 'unlock_doors']);
  assert.equal(tools.find((t) => t.name === 'get_vehicle_telemetry')?.annotations?.readOnlyHint, true);
  assert.equal(tools.find((t) => t.name === 'unlock_doors')?.annotations?.readOnlyHint, false);
  await v.client.close();
});

test('rejects out of range arguments', async () => {
  const v = await visitor();
  const result: any = await v.call('start_engine', { durationMinutes: 99 }).catch((e) => ({ isError: true, thrown: String(e) }));
  assert.equal(result.isError, true);
  await v.client.close();
});

test('CORS: preflight names the headers, exposes mcp-session-id, and a foreign origin gets 403', async () => {
  const pre = await fetch(`${base}/api/mcp`, {
    method: 'OPTIONS',
    headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, mcp-method, mcp-name' },
  });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get('access-control-allow-origin'), ORIGIN);
  assert.match(pre.headers.get('access-control-allow-headers') ?? '', /mcp-method/);
  assert.match(pre.headers.get('access-control-expose-headers') ?? '', /mcp-session-id/);
  const foreign = await fetch(`${base}/api/mcp`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(foreign.status, 403);
});

test('passkey flow: open the trunk, then the same token is replayed', async () => {
  const v = await visitor();
  assert.equal((await v.register()).status, 200);
  const args = { zone: 'trunk' };

  const approval = await v.approve('unlock_doors', args);
  assert.equal(approval.status, 200);
  const token = approval.json.approvalToken as string;

  const opened = await v.call('unlock_doors', args, { [APPROVAL_TOKEN_META]: token, [IDEMPOTENCY_KEY_META]: 'one' });
  assert.equal(opened.isError, undefined);
  const status = v.text(await v.call('get_vehicle_telemetry', {}));
  assert.equal(status.trunk, 'unlocked');
  assert.equal(status.doors, 'locked');

  const replay = await v.call('unlock_doors', args, { [APPROVAL_TOKEN_META]: token, [IDEMPOTENCY_KEY_META]: 'two' });
  assert.equal(replay.isError, true);
  assert.equal(v.text(replay).code, 'replayed');
  await v.client.close();
});

test('a call without a token never opens anything', async () => {
  const v = await visitor();
  const result = await v.call('unlock_doors', { zone: 'all' });
  assert.equal(result.isError, true);
  assert.equal(v.text(result).status, 403);
  assert.equal(v.text(await v.call('get_vehicle_telemetry', {})).doors, 'locked');
  await v.client.close();
});

test('the challenge is bound to the call: a token cannot be minted for other arguments', async () => {
  const v = await visitor();
  await v.register();
  const options = await v.post('/api/webauthn/challenge', { call: { name: 'unlock_doors', arguments: { zone: 'trunk' } } });
  const response = v.post('/api/webauthn/verify', {
    response: (new SoftAuthenticator('localhost', ORIGIN)).assert(options.json.challenge),
    call: { name: 'unlock_doors', arguments: { zone: 'all' } },
  });
  assert.equal((await response).status, 400);
  await v.client.close();
});

test('passkeys cannot approve tools outside the verify list', async () => {
  const v = await visitor();
  await v.register();
  const result = await v.approve('set_climate_control', { targetTemp: 20, enabled: true });
  assert.equal(result.status, 400);
  await v.client.close();
});

test('a visitor without a passkey cannot get a challenge', async () => {
  const v = await visitor();
  const result = await v.approve('start_engine', { durationMinutes: 5 });
  assert.equal(result.status, 409);
  await v.client.close();
});

test('one visitor cannot use another visitor\'s approval', async () => {
  const owner = await visitor();
  await owner.register();
  const token = (await owner.approve('start_engine', { durationMinutes: 5 })).json.approvalToken as string;
  const thief = await visitor();
  const result = await thief.call('start_engine', { durationMinutes: 5 }, { [APPROVAL_TOKEN_META]: token });
  assert.equal(thief.text(result).code, 'visitor');
  await owner.client.close();
  await thief.client.close();
});

test('the status endpoint shows the same car as the telemetry tool', async () => {
  const v = await visitor();
  const response = await fetch(`${base}/api/car`, { headers: { cookie: v.cookie } });
  const car = (await response.json()) as Record<string, unknown>;
  assert.deepEqual(car, v.text(await v.call('get_vehicle_telemetry', {})));
  await v.client.close();
});

test('a visitor id passed by the app is adopted and sent back as the cookie', async () => {
  const id = 'a'.repeat(32);
  const response = await fetch(`${base}/api/session?visitor=${id}`);
  assert.equal(((await response.json()) as { visitorId: string }).visitorId, id);
  assert.match(response.headers.get('set-cookie') ?? '', new RegExp(`car_visitor=${id}`));
  const bad = await fetch(`${base}/api/session?visitor=not-hex`);
  assert.notEqual(((await bad.json()) as { visitorId: string }).visitorId, 'not-hex');
});

test('the app site association file is served only when an app id is configured', inProcessOnly, async () => {
  assert.equal((await fetch(`${base}/.well-known/apple-app-site-association`)).status, 404);
  const { app } = createApp({ ...config, appleAppId: 'TEAM123.com.example.car' });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/.well-known/apple-app-site-association`;
  const body = (await (await fetch(url)).json()) as { webcredentials: { apps: string[] } };
  assert.deepEqual(body.webcredentials.apps, ['TEAM123.com.example.car']);
  await new Promise((resolve) => server.close(() => resolve(null)));
});

test('serves the built web app, a page fallback, and the site key file, but no page for API or well-known misses', inProcessOnly, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'car-static-'));
  fs.mkdirSync(path.join(dir, '.well-known'));
  fs.writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>car</title>');
  fs.writeFileSync(path.join(dir, '.well-known', 'tensorpass-site.txt'), 'tensorpass-key=tpk_test\n');
  const { app } = createApp(config, Date.now, { staticDir: dir });
  const server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const url = (p: string) => `http://127.0.0.1:${(server.address() as AddressInfo).port}${p}`;
  assert.match(await (await fetch(url('/'))).text(), /<title>car/);
  assert.match(await (await fetch(url('/some/page'))).text(), /<title>car/);
  assert.equal(await (await fetch(url('/.well-known/tensorpass-site.txt'))).text(), 'tensorpass-key=tpk_test\n');
  assert.equal((await fetch(url('/api/nope'))).status, 404);
  assert.equal((await fetch(url('/.well-known/missing.txt'))).status, 404);
  assert.equal(((await (await fetch(url('/api/session'))).json()) as { hasPasskey: boolean }).hasPasskey, false);
  await new Promise((resolve) => server.close(() => resolve(null)));
  fs.rmSync(dir, { recursive: true });
});
