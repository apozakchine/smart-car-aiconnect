// Client side of the passkey flow: bind a passkey, and approve one tool call with it (Face ID / Touch ID on Apple).
import { api, ApiError } from '../lib/api.ts';
import {
  assertionJSON,
  creationOptions,
  registrationJSON,
  requestOptions,
  type CreationOptionsJSON,
  type RequestOptionsJSON,
} from './webauthnJson.ts';

export class PasskeyUnavailable extends Error {}

function assertSupported(): void {
  if (!window.isSecureContext || !navigator.credentials || !('PublicKeyCredential' in window)) {
    throw new PasskeyUnavailable('Passkeys need HTTPS (or localhost) and a browser that supports WebAuthn.');
  }
}

/** Binds a new passkey to this visitor. */
export async function registerPasskey(): Promise<void> {
  assertSupported();
  const options = await api<CreationOptionsJSON>('/api/webauthn/register/options', {});
  const credential = (await navigator.credentials.create({ publicKey: creationOptions(options) })) as PublicKeyCredential | null;
  if (!credential) throw new PasskeyUnavailable('No passkey was created.');
  await api('/api/webauthn/register/verify', { response: registrationJSON(credential) });
}

export interface CallToApprove {
  name: string;
  arguments: Record<string, unknown>;
}

/**
 * Asks the server for a challenge bound to this call, has the user confirm with the passkey, and returns the server's
 * one time approval token for exactly this call. `signal` aborts the system prompt when the card times out or the
 * visitor presses Stop.
 */
export async function approveWithPasskey(call: CallToApprove, signal: AbortSignal): Promise<string> {
  assertSupported();
  const body = { call: { name: call.name, arguments: call.arguments } };
  let options: RequestOptionsJSON;
  try {
    options = await api<RequestOptionsJSON>('/api/webauthn/challenge', body, signal);
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) {
      throw new PasskeyUnavailable('Bind a passkey first (button in the header).');
    }
    throw error;
  }
  const credential = (await navigator.credentials.get({ publicKey: requestOptions(options), signal })) as PublicKeyCredential | null;
  if (!credential) throw new PasskeyUnavailable('The confirmation was cancelled.');
  const { approvalToken } = await api<{ approvalToken: string }>(
    '/api/webauthn/verify',
    { ...body, response: assertionJSON(credential) },
    signal,
  );
  return approvalToken;
}
