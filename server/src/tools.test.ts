// Tests of the critical tools: approval token, replay, mismatches and idempotency keys.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { MemoryApprovalTokenStore, issueApprovalToken } from '@tensorpass/aiconnect/approval-token';
import { CarFleet } from './carState.ts';
import { IdempotencyStore } from './stores.ts';
import { APPROVAL_TOKEN_META, IDEMPOTENCY_KEY_META, callTool, type ToolDeps, type ToolResult } from './tools.ts';

const KEY = randomBytes(32);

function setup() {
  const deps: ToolDeps = {
    fleet: new CarFleet(),
    approvalKey: KEY,
    approvalStore: new MemoryApprovalTokenStore(),
    idempotency: new IdempotencyStore<ToolResult>(),
  };
  const token = (toolName: string, args: unknown, visitorId = 'v1', ttl = 60_000) =>
    issueApprovalToken({ toolName, arguments: args, visitorId, expiresAt: Date.now() + ttl }, KEY);
  return { deps, token };
}

const body = (result: ToolResult) => JSON.parse(result.content[0]?.text ?? '{}') as Record<string, unknown>;

test('telemetry needs no approval', async () => {
  const { deps } = setup();
  const result = await callTool('get_vehicle_telemetry', {}, { visitorId: 'v1' }, deps);
  assert.equal(result.isError, undefined);
  assert.equal(body(result).doors, 'locked');
  assert.equal(body(result).trunk, 'locked');
});

test('climate control changes the target without a token', async () => {
  const { deps } = setup();
  const result = await callTool('set_climate_control', { targetTemp: 23, enabled: true }, { visitorId: 'v1' }, deps);
  assert.deepEqual(body(result).climate, { enabled: true, targetTempC: 23 });
});

test('unlock_doors without a token is refused and changes nothing', async () => {
  const { deps } = setup();
  const result = await callTool('unlock_doors', { zone: 'trunk' }, { visitorId: 'v1' }, deps);
  assert.equal(result.isError, true);
  assert.equal(body(result).status, 403);
  assert.equal(body(result).code, 'approval_required');
  assert.equal(deps.fleet.get('v1').trunk, 'locked');
});

test('a valid token unlocks the trunk once; the same token again is replayed', async () => {
  const { deps, token } = setup();
  const args = { zone: 'trunk' };
  const t = token('unlock_doors', args);
  const first = await callTool('unlock_doors', args, { visitorId: 'v1', meta: { [APPROVAL_TOKEN_META]: t } }, deps);
  assert.equal(first.isError, undefined);
  assert.equal(deps.fleet.get('v1').trunk, 'unlocked');
  assert.equal(deps.fleet.get('v1').doors, 'locked');

  const again = await callTool('unlock_doors', args, { visitorId: 'v1', meta: { [APPROVAL_TOKEN_META]: t } }, deps);
  assert.equal(again.isError, true);
  assert.equal(body(again).code, 'replayed');
});

test('a token bound to other arguments, another tool or another visitor is refused and not spent', async () => {
  const { deps, token } = setup();
  const t = token('unlock_doors', { zone: 'trunk' });
  const meta = { [APPROVAL_TOKEN_META]: t };
  assert.equal(body(await callTool('unlock_doors', { zone: 'all' }, { visitorId: 'v1', meta }, deps)).code, 'arguments');
  assert.equal(body(await callTool('start_engine', { durationMinutes: 5 }, { visitorId: 'v1', meta }, deps)).code, 'tool');
  assert.equal(body(await callTool('unlock_doors', { zone: 'trunk' }, { visitorId: 'v2', meta }, deps)).code, 'visitor');
  // The right call still works: the wrong ones did not burn the token.
  const ok = await callTool('unlock_doors', { zone: 'trunk' }, { visitorId: 'v1', meta }, deps);
  assert.equal(ok.isError, undefined);
});

test('an expired token is refused', async () => {
  const { deps, token } = setup();
  const t = token('start_engine', { durationMinutes: 10 }, 'v1', 5);
  await new Promise((resolve) => setTimeout(resolve, 20));
  const result = await callTool('start_engine', { durationMinutes: 10 }, { visitorId: 'v1', meta: { [APPROVAL_TOKEN_META]: t } }, deps);
  assert.equal(body(result).code, 'expired');
  assert.equal(deps.fleet.get('v1').engine, 'off');
});

test('three copies of one call with one idempotency key run once and share the answer', async () => {
  const { deps, token } = setup();
  const args = { durationMinutes: 10 };
  const meta = { [APPROVAL_TOKEN_META]: token('start_engine', args), [IDEMPOTENCY_KEY_META]: 'k-1' };
  const results = await Promise.all([1, 2, 3].map(() => callTool('start_engine', args, { visitorId: 'v1', meta }, deps)));
  for (const result of results) assert.equal(result.isError, undefined);
  assert.equal(new Set(results.map((r) => r.content[0]?.text)).size, 1);
  assert.equal(deps.fleet.get('v1').engine, 'running');
  // A late copy still gets the first answer instead of "replayed".
  const late = await callTool('start_engine', args, { visitorId: 'v1', meta }, deps);
  assert.equal(late.isError, undefined);
});

test('the same token with a new idempotency key is a new call and is replayed', async () => {
  const { deps, token } = setup();
  const args = { zone: 'all' };
  const t = token('unlock_doors', args);
  const first = await callTool('unlock_doors', args, { visitorId: 'v1', meta: { [APPROVAL_TOKEN_META]: t, [IDEMPOTENCY_KEY_META]: 'a' } }, deps);
  assert.equal(first.isError, undefined);
  const second = await callTool('unlock_doors', args, { visitorId: 'v1', meta: { [APPROVAL_TOKEN_META]: t, [IDEMPOTENCY_KEY_META]: 'b' } }, deps);
  assert.equal(body(second).code, 'replayed');
});

test('a refused copy is not remembered, so a properly approved call with the same key can still run', async () => {
  const { deps, token } = setup();
  const args = { zone: 'trunk' };
  const refused = await callTool('unlock_doors', args, { visitorId: 'v1', meta: { [IDEMPOTENCY_KEY_META]: 'k' } }, deps);
  assert.equal(refused.isError, true);
  const meta = { [APPROVAL_TOKEN_META]: token('unlock_doors', args), [IDEMPOTENCY_KEY_META]: 'k' };
  const ok = await callTool('unlock_doors', args, { visitorId: 'v1', meta }, deps);
  assert.equal(ok.isError, undefined);
});

test('start_engine reports when it ends and turns the climate on', async () => {
  const { deps, token } = setup();
  const args = { durationMinutes: 15 };
  const result = await callTool('start_engine', args, { visitorId: 'v1', meta: { [APPROVAL_TOKEN_META]: token('start_engine', args) } }, deps);
  const data = body(result);
  assert.equal(data.engine, 'running');
  assert.equal(data.durationMinutes, 15);
  assert.ok(Date.parse(String(data.endsAt)) > Date.now() + 14 * 60_000);
  assert.equal(deps.fleet.get('v1').climate.enabled, true);
});
