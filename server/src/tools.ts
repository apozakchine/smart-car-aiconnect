// The four MCP tools. The critical ones (unlock_doors, start_engine) refuse to run without a one time approval
// token that the passkey step issued, and they run once per idempotency key.
import { z } from 'zod';
import {
  APPROVAL_TOKEN_META,
  ApprovalTokenError,
  verifyApprovalToken,
  hashArguments,
  type ApprovalTokenStore,
} from '@tensorpass/aiconnect/approval-token';
import type { CarFleet } from './carState.ts';
import type { IdempotencyStore } from './stores.ts';

/** The _meta key the SDK's McpToolSource puts on each call (the published 0.1.27 does not export it yet). */
export const IDEMPOTENCY_KEY_META = 'app.tensorpass/idempotencyKey';
export { APPROVAL_TOKEN_META };

/** Tools the passkey step may approve. The server issues approval tokens for these tools only. */
export const VERIFIED_TOOLS: ReadonlySet<string> = new Set(['unlock_doors', 'start_engine']);

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

export interface ToolContext {
  visitorId: string;
  /** The call's _meta: the approval token and the idempotency key travel here. */
  meta?: Record<string, unknown>;
}

export interface ToolDeps {
  fleet: CarFleet;
  approvalKey: Uint8Array;
  approvalStore: ApprovalTokenStore;
  idempotency: IdempotencyStore<ToolResult>;
  now?: () => number;
}

const ok = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(value) }] });

/** A refusal the model can read. `code` is machine readable; the text starts with the HTTP status it stands for. */
export const forbidden = (code: string, message: string): ToolResult => ({
  isError: true,
  content: [{ type: 'text', text: JSON.stringify({ status: 403, error: 'Forbidden', code, message }) }],
});

export const inputShapes = {
  get_vehicle_telemetry: {},
  set_climate_control: {
    targetTemp: z.number().min(16).max(28).describe('Target cabin temperature in °C, 16 to 28'),
    enabled: z.boolean().describe('Turn the climate control on or off'),
  },
  unlock_doors: {
    zone: z.enum(['all', 'trunk']).describe("'all' unlocks the doors, 'trunk' unlocks only the trunk"),
  },
  start_engine: {
    durationMinutes: z.number().int().min(5).max(20).describe('How long the engine runs, 5 to 20 minutes'),
  },
} as const;

export const toolInfo = {
  get_vehicle_telemetry: {
    title: 'Vehicle status',
    description: 'Read the car: battery or fuel percent, cabin temperature, doors, trunk, engine and location.',
    annotations: { readOnlyHint: true },
  },
  set_climate_control: {
    title: 'Climate control',
    description: 'Turn the cabin climate control on or off and set the target temperature (16 to 28 °C).',
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  unlock_doors: {
    title: 'Unlock doors or trunk',
    description: 'Unlock all doors or only the trunk. Needs the owner to confirm with a passkey.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  start_engine: {
    title: 'Start engine',
    description: 'Start the engine to warm up or cool down the cabin for 5 to 20 minutes. Needs a passkey.',
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
} as const;

export type ToolName = keyof typeof inputShapes;

export const isToolName = (name: string): name is ToolName => name in inputShapes;

/**
 * Runs a critical action once. Order matters: the idempotency key comes first, because the first copy of a call
 * spends the approval token, and a later copy would read as "replayed" if it reached the verifier.
 */
async function runGuarded(
  toolName: ToolName,
  args: Record<string, unknown>,
  ctx: ToolContext,
  deps: ToolDeps,
  action: () => unknown,
): Promise<ToolResult> {
  const execute = async (): Promise<ToolResult> => {
    const token = ctx.meta?.[APPROVAL_TOKEN_META];
    if (typeof token !== 'string' || !token) {
      return forbidden('approval_required', 'This action needs the owner to confirm with a passkey.');
    }
    try {
      await verifyApprovalToken(
        token,
        { toolName, arguments: args, visitorId: ctx.visitorId },
        { key: deps.approvalKey, store: deps.approvalStore, now: deps.now },
      );
    } catch (error) {
      if (error instanceof ApprovalTokenError) {
        return forbidden(error.reason, `The approval was refused: ${error.reason}.`);
      }
      throw error;
    }
    return ok(action());
  };

  const key = ctx.meta?.[IDEMPOTENCY_KEY_META];
  if (typeof key === 'string' && key) {
    const scope = `${ctx.visitorId}:${toolName}:${hashArguments(args)}:${key}`;
    // Only a success is kept: a refused copy must not hide a later, properly approved one.
    return deps.idempotency.run(scope, execute, (result) => !result.isError);
  }
  return execute();
}

export async function callTool(
  name: ToolName,
  args: Record<string, unknown>,
  ctx: ToolContext,
  deps: ToolDeps,
): Promise<ToolResult> {
  const { fleet } = deps;
  const now = deps.now ?? Date.now;
  switch (name) {
    case 'get_vehicle_telemetry':
      return ok(fleet.telemetry(ctx.visitorId));

    case 'set_climate_control': {
      const car = fleet.get(ctx.visitorId);
      car.climate = { enabled: Boolean(args.enabled), targetTempC: Number(args.targetTemp) };
      return ok({ climate: car.climate, cabinTempC: car.cabinTempC });
    }

    case 'unlock_doors':
      return runGuarded(name, args, ctx, deps, () => {
        const car = fleet.get(ctx.visitorId);
        if (args.zone === 'trunk') car.trunk = 'unlocked';
        else car.doors = 'unlocked';
        return { zone: args.zone, doors: car.doors, trunk: car.trunk };
      });

    case 'start_engine':
      return runGuarded(name, args, ctx, deps, () => {
        const car = fleet.get(ctx.visitorId);
        const minutes = Number(args.durationMinutes);
        car.engine = 'running';
        car.engineEndsAt = now() + minutes * 60_000;
        if (!car.climate.enabled) car.climate.enabled = true;
        return {
          engine: car.engine,
          durationMinutes: minutes,
          endsAt: new Date(car.engineEndsAt).toISOString(),
          targetTempC: car.climate.targetTempC,
          cabinTempC: car.cabinTempC,
        };
      });
  }
}
