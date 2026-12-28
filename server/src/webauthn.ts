// Passkey registration and the authentication step that ends in a one time approval token.
import { randomBytes } from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import { hashArguments, issueApprovalToken } from '@tensorpass/aiconnect/approval-token';
import type { Config } from './config.ts';
import type { ChallengeStore, CredentialStore } from './stores.ts';
import { VERIFIED_TOOLS } from './tools.ts';

/** An approval token is good for the call it names, for this long. */
export const APPROVAL_LIFETIME_MS = 2 * 60_000;

export class PasskeyError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export interface CallToApprove {
  name: string;
  arguments: Record<string, unknown>;
}

export class PasskeyService {
  constructor(
    private readonly config: Config,
    private readonly credentials: CredentialStore,
    private readonly challenges: ChallengeStore,
    private readonly now: () => number = Date.now,
  ) {}

  hasPasskey(visitorId: string): boolean {
    return this.credentials.list(visitorId).length > 0;
  }

  async registrationOptions(visitorId: string) {
    const options = await generateRegistrationOptions({
      rpName: this.config.rpName,
      rpID: this.config.rpID,
      userName: `driver-${visitorId.slice(0, 6)}`,
      userDisplayName: 'Car owner (demo)',
      userID: new TextEncoder().encode(visitorId),
      attestationType: 'none',
      excludeCredentials: this.credentials.list(visitorId).map((c) => ({ id: c.id, transports: c.transports })),
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    });
    this.challenges.put(visitorId, { kind: 'register', challenge: options.challenge });
    return options;
  }

  async verifyRegistration(visitorId: string, response: RegistrationResponseJSON): Promise<void> {
    const pending = this.challenges.take(visitorId, 'register');
    if (!pending) throw new PasskeyError(400, 'No registration in progress, or it expired.');
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: this.config.webauthnOrigins,
      expectedRPID: this.config.rpID,
      requireUserVerification: true,
    });
    if (!result.verified) throw new PasskeyError(400, 'The passkey could not be verified.');
    const { credential } = result.registrationInfo;
    this.credentials.add(visitorId, {
      id: credential.id,
      publicKey: credential.publicKey,
      counter: credential.counter,
      transports: credential.transports,
    });
  }

  /** The challenge for approving one call. It is bound to the tool and its arguments. */
  async authenticationOptions(visitorId: string, call: CallToApprove) {
    this.assertApprovable(call);
    const stored = this.credentials.list(visitorId);
    if (!stored.length) throw new PasskeyError(409, 'No passkey is registered. Register one first.');
    const options = await generateAuthenticationOptions({
      rpID: this.config.rpID,
      userVerification: 'required',
      allowCredentials: stored.map((c) => ({ id: c.id, transports: c.transports })),
    });
    this.challenges.put(visitorId, {
      kind: 'authenticate',
      challenge: options.challenge,
      toolName: call.name,
      argumentsHash: hashArguments(call.arguments),
    });
    return options;
  }

  /** Checks the assertion and signs the one time token for exactly the call the challenge was issued for. */
  async approve(visitorId: string, response: AuthenticationResponseJSON, call: CallToApprove): Promise<string> {
    this.assertApprovable(call);
    const pending = this.challenges.take(visitorId, 'authenticate');
    if (!pending) throw new PasskeyError(400, 'No confirmation in progress, or it expired.');
    if (pending.toolName !== call.name || pending.argumentsHash !== hashArguments(call.arguments)) {
      throw new PasskeyError(400, 'The confirmation was issued for a different action.');
    }
    const credential = this.credentials.list(visitorId).find((c) => c.id === response.id);
    if (!credential) throw new PasskeyError(400, 'Unknown passkey.');
    const result = await verifyAuthenticationResponse({
      response,
      expectedChallenge: pending.challenge,
      expectedOrigin: this.config.webauthnOrigins,
      expectedRPID: this.config.rpID,
      credential,
      requireUserVerification: true,
    });
    if (!result.verified) throw new PasskeyError(400, 'The passkey could not be verified.');
    this.credentials.updateCounter(visitorId, credential.id, result.authenticationInfo.newCounter);
    return issueApprovalToken(
      { toolName: call.name, arguments: call.arguments, visitorId, expiresAt: this.now() + APPROVAL_LIFETIME_MS },
      this.config.approvalKey,
      { now: this.now },
    );
  }

  /** Only tools the rules put behind verify get a token, so a passkey cannot approve any other tool. */
  private assertApprovable(call: CallToApprove): void {
    if (!VERIFIED_TOOLS.has(call.name)) throw new PasskeyError(400, `${call.name} does not take a passkey approval.`);
  }
}

export const newVisitorId = (): string => randomBytes(16).toString('hex');
