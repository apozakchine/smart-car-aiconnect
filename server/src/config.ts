// Reads the server's settings from the environment, so every other file takes a plain object.
import { randomBytes } from 'node:crypto';

export interface Config {
  port: number;
  /** WebAuthn relying party id: the host name the passkeys are bound to. */
  rpID: string;
  rpName: string;
  /** Origins a passkey ceremony may come from. */
  webauthnOrigins: string[];
  /** Origins that may call the API from another origin. */
  allowedOrigins: string[];
  /** The key that signs approval tokens. At least 32 bytes. */
  approvalKey: Uint8Array;
  /** TEAMID.bundle.id of the iOS app. When set, the server publishes the file iOS needs to allow passkeys in its web view. */
  appleAppId?: string;
}

const list = (value: string | undefined, fallback: string[]): string[] => {
  const items = (value ?? '').split(',').map((item) => item.trim()).filter(Boolean);
  return items.length ? items : fallback;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const webauthnOrigins = list(env.WEBAUTHN_ORIGINS, ['http://localhost:5173']);
  let approvalKey: Uint8Array;
  if (env.APPROVAL_KEY && env.APPROVAL_KEY.length >= 64) {
    approvalKey = Uint8Array.from(Buffer.from(env.APPROVAL_KEY, 'hex'));
  } else {
    approvalKey = randomBytes(32);
    console.warn('APPROVAL_KEY is not set: using a random key, so approval tokens die on restart.');
  }
  return {
    port: Number(env.PORT ?? 8787),
    rpID: env.WEBAUTHN_RP_ID ?? 'localhost',
    rpName: 'Smart Car Assistant',
    webauthnOrigins,
    allowedOrigins: list(env.ALLOWED_ORIGINS, webauthnOrigins),
    approvalKey,
    appleAppId: env.APPLE_APP_ID || undefined,
  };
}
