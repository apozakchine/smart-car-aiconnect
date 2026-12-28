// Small in-memory stores the server shares. A production site would back these with a database or Redis.

export interface StoredCredential {
  id: string;
  publicKey: Uint8Array<ArrayBuffer>;
  counter: number;
  transports?: string[];
}

/** Passkeys per visitor. */
export class CredentialStore {
  private readonly byVisitor = new Map<string, StoredCredential[]>();

  list(visitorId: string): StoredCredential[] {
    return this.byVisitor.get(visitorId) ?? [];
  }

  add(visitorId: string, credential: StoredCredential): void {
    this.byVisitor.set(visitorId, [...this.list(visitorId).filter((c) => c.id !== credential.id), credential]);
  }

  updateCounter(visitorId: string, id: string, counter: number): void {
    const found = this.list(visitorId).find((c) => c.id === id);
    if (found) found.counter = counter;
  }
}

export interface PendingChallenge {
  challenge: string;
  kind: 'register' | 'authenticate';
  /** For an authentication challenge: the call the passkey will approve. */
  toolName?: string;
  argumentsHash?: string;
  expiresAt: number;
}

/** One live challenge per visitor and kind. Reading a challenge removes it, so it works once. */
export class ChallengeStore {
  private readonly pending = new Map<string, PendingChallenge>();

  constructor(private readonly now: () => number = Date.now) {}

  put(visitorId: string, value: Omit<PendingChallenge, 'expiresAt'>, ttlMs = 2 * 60_000): void {
    this.pending.set(`${visitorId}:${value.kind}`, { ...value, expiresAt: this.now() + ttlMs });
  }

  take(visitorId: string, kind: PendingChallenge['kind']): PendingChallenge | null {
    const key = `${visitorId}:${kind}`;
    const found = this.pending.get(key);
    this.pending.delete(key);
    return found && found.expiresAt > this.now() ? found : null;
  }
}

/**
 * Results of calls that carry an idempotency key. The browser may send one approved call twice by itself, and every
 * copy carries the same key. The promise is stored before the work starts, so copies that arrive while the first
 * one is still running share its answer instead of running again.
 */
export class IdempotencyStore<T> {
  private readonly runs = new Map<string, { promise: Promise<T>; expiresAt: number }>();

  constructor(private readonly now: () => number = Date.now, private readonly ttlMs = 10 * 60_000) {}

  /** Runs `work` once per key. A failed run is forgotten, so a later copy may try again. */
  run(key: string, work: () => Promise<T>, keep: (result: T) => boolean = () => true): Promise<T> {
    this.sweep();
    const existing = this.runs.get(key);
    if (existing) return existing.promise;
    const promise = work();
    this.runs.set(key, { promise, expiresAt: this.now() + this.ttlMs });
    promise.then(
      (result) => {
        if (!keep(result)) this.runs.delete(key);
      },
      () => this.runs.delete(key),
    );
    return promise;
  }

  private sweep(): void {
    const now = this.now();
    for (const [key, entry] of this.runs) if (entry.expiresAt <= now) this.runs.delete(key);
  }
}
