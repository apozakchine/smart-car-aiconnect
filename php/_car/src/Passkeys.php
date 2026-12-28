<?php
// Passkey (WebAuthn) registration and the confirmation step that ends in an approval token. ES256, "none" attestation.
declare(strict_types=1);

namespace Car;

use RuntimeException;

final class PasskeyError extends RuntimeException
{
    public function __construct(public readonly int $status, string $message)
    {
        parent::__construct($message);
    }
}

final class Passkeys
{
    public function __construct(private readonly Config $config, private readonly Db $db, private readonly Tokens $tokens)
    {
    }

    public function hasPasskey(string $visitor): bool
    {
        $q = $this->db->pdo->prepare('SELECT 1 FROM credentials WHERE visitor = ? LIMIT 1');
        $q->execute([$visitor]);
        return $q->fetch() !== false;
    }

    /** @return array<int,array{id:string,transports:array}> */
    private function credentials(string $visitor): array
    {
        $q = $this->db->pdo->prepare('SELECT id, transports FROM credentials WHERE visitor = ?');
        $q->execute([$visitor]);
        return array_map(fn ($r) => ['id' => $r['id'], 'transports' => json_decode($r['transports'], true) ?: []], $q->fetchAll());
    }

    private function putChallenge(string $visitor, string $kind, string $challenge, ?string $tool = null, ?string $hash = null): void
    {
        $this->db->pdo->prepare('INSERT OR REPLACE INTO challenges (visitor, kind, challenge, tool, args_hash, expires) VALUES (?, ?, ?, ?, ?, ?)')
            ->execute([$visitor, $kind, $challenge, $tool, $hash, Util::nowMs() + 120_000]);
    }

    /** A challenge works once: reading it removes it. */
    private function takeChallenge(string $visitor, string $kind): ?array
    {
        $q = $this->db->pdo->prepare('SELECT * FROM challenges WHERE visitor = ? AND kind = ?');
        $q->execute([$visitor, $kind]);
        $row = $q->fetch();
        $this->db->pdo->prepare('DELETE FROM challenges WHERE visitor = ? AND kind = ?')->execute([$visitor, $kind]);
        return $row && (int) $row['expires'] > Util::nowMs() ? $row : null;
    }

    public function registrationOptions(string $visitor): array
    {
        $challenge = Util::b64u(random_bytes(32));
        $this->putChallenge($visitor, 'register', $challenge);
        return [
            'challenge' => $challenge,
            'rp' => ['name' => $this->config->rpName, 'id' => $this->config->rpId],
            'user' => ['id' => Util::b64u($visitor), 'name' => 'driver-' . substr($visitor, 0, 6), 'displayName' => 'Car owner (demo)'],
            'pubKeyCredParams' => [['type' => 'public-key', 'alg' => -7]],
            'timeout' => 60000,
            'attestation' => 'none',
            'excludeCredentials' => array_map(fn ($c) => ['id' => $c['id'], 'type' => 'public-key', 'transports' => $c['transports']], $this->credentials($visitor)),
            'authenticatorSelection' => ['residentKey' => 'preferred', 'userVerification' => 'required'],
        ];
    }

    public function verifyRegistration(string $visitor, mixed $response): void
    {
        $pending = $this->takeChallenge($visitor, 'register');
        if ($pending === null) {
            throw new PasskeyError(400, 'No registration in progress, or it expired.');
        }
        $inner = is_array($response['response'] ?? null) ? $response['response'] : [];
        $this->checkClientData($inner['clientDataJSON'] ?? null, 'webauthn.create', $pending['challenge']);
        $attestation = self::decodeCbor(Util::unb64u((string) ($inner['attestationObject'] ?? '')));
        if (!is_array($attestation) || ($attestation['fmt'] ?? null) !== 'none' || !is_string($attestation['authData'] ?? null)) {
            throw new PasskeyError(400, 'Unsupported attestation.');
        }
        $auth = $attestation['authData'];
        $this->checkAuthData($auth, 0x45);
        $idLength = (ord($auth[53]) << 8) | ord($auth[54]);
        $credentialId = substr($auth, 55, $idLength);
        $offset = 55 + $idLength;
        $cose = self::decodeCbor(substr($auth, $offset), true);
        if (!is_array($cose) || ($cose[1] ?? null) !== 2 || ($cose[3] ?? null) !== -7 || ($cose[-1] ?? null) !== 1
            || strlen((string) ($cose[-2] ?? '')) !== 32 || strlen((string) ($cose[-3] ?? '')) !== 32) {
            throw new PasskeyError(400, 'Only ES256 passkeys are supported.');
        }
        if (($response['id'] ?? null) !== Util::b64u($credentialId)) {
            throw new PasskeyError(400, 'The credential id does not match.');
        }
        // A P-256 public key as SubjectPublicKeyInfo: a fixed header, then 0x04 || x || y.
        $der = hex2bin('3059301306072a8648ce3d020106082a8648ce3d030107034200') . "\x04" . $cose[-2] . $cose[-3];
        $pem = "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($der), 64, "\n") . "-----END PUBLIC KEY-----\n";
        $transports = is_array($inner['transports'] ?? null) ? array_values(array_filter($inner['transports'], 'is_string')) : [];
        $counter = unpack('N', substr($auth, 33, 4))[1];
        $this->db->pdo->prepare('INSERT OR REPLACE INTO credentials (id, visitor, pem, counter, transports) VALUES (?, ?, ?, ?, ?)')
            ->execute([Util::b64u($credentialId), $visitor, $pem, $counter, json_encode($transports)]);
    }

    private function assertApprovable(string $name): void
    {
        if (!in_array($name, Tools::VERIFIED, true)) {
            throw new PasskeyError(400, $name . ' does not take a passkey approval.');
        }
    }

    /** The challenge for approving one call. It is bound to the tool and its arguments. */
    public function authenticationOptions(string $visitor, string $tool, array $arguments): array
    {
        $this->assertApprovable($tool);
        $credentials = $this->credentials($visitor);
        if ($credentials === []) {
            throw new PasskeyError(409, 'No passkey is registered. Register one first.');
        }
        $challenge = Util::b64u(random_bytes(32));
        $this->putChallenge($visitor, 'authenticate', $challenge, $tool, Util::hashArguments(Tools::normalizeArgs($tool, $arguments)));
        return [
            'challenge' => $challenge,
            'rpId' => $this->config->rpId,
            'timeout' => 60000,
            'userVerification' => 'required',
            'allowCredentials' => array_map(fn ($c) => ['id' => $c['id'], 'type' => 'public-key', 'transports' => $c['transports']], $credentials),
        ];
    }

    /** Checks the assertion and signs the one time token for exactly the call the challenge was issued for. */
    public function approve(string $visitor, mixed $response, string $tool, array $arguments): string
    {
        $this->assertApprovable($tool);
        $arguments = Tools::normalizeArgs($tool, $arguments);
        $pending = $this->takeChallenge($visitor, 'authenticate');
        if ($pending === null) {
            throw new PasskeyError(400, 'No confirmation in progress, or it expired.');
        }
        if ($pending['tool'] !== $tool || $pending['args_hash'] !== Util::hashArguments($arguments)) {
            throw new PasskeyError(400, 'The confirmation was issued for a different action.');
        }
        $q = $this->db->pdo->prepare('SELECT pem, counter FROM credentials WHERE id = ? AND visitor = ?');
        $q->execute([(string) ($response['id'] ?? ''), $visitor]);
        $credential = $q->fetch();
        if (!$credential) {
            throw new PasskeyError(400, 'Unknown passkey.');
        }
        $inner = is_array($response['response'] ?? null) ? $response['response'] : [];
        $clientData = $this->checkClientData($inner['clientDataJSON'] ?? null, 'webauthn.get', $pending['challenge']);
        $auth = Util::unb64u((string) ($inner['authenticatorData'] ?? ''));
        $signature = Util::unb64u((string) ($inner['signature'] ?? ''));
        if ($auth === null || $signature === null) {
            throw new PasskeyError(400, 'The passkey could not be verified.');
        }
        $this->checkAuthData($auth, 0x05);
        $signed = $auth . hash('sha256', $clientData, true);
        if (openssl_verify($signed, $signature, $credential['pem'], OPENSSL_ALGO_SHA256) !== 1) {
            throw new PasskeyError(400, 'The passkey could not be verified.');
        }
        $counter = unpack('N', substr($auth, 33, 4))[1];
        $stored = (int) $credential['counter'];
        if (($counter > 0 || $stored > 0) && $counter <= $stored) {
            throw new PasskeyError(400, 'The passkey counter went backwards.');
        }
        $this->db->pdo->prepare('UPDATE credentials SET counter = ? WHERE id = ?')->execute([$counter, (string) $response['id']]);
        return $this->tokens->issue($tool, $arguments, $visitor);
    }

    /** Checks type, challenge and origin of clientDataJSON; returns its raw bytes (they are part of what is signed). */
    private function checkClientData(mixed $encoded, string $type, string $challenge): string
    {
        $raw = is_string($encoded) ? Util::unb64u($encoded) : null;
        $data = $raw === null ? null : json_decode($raw, true);
        if (!is_array($data) || ($data['type'] ?? null) !== $type || !hash_equals($challenge, (string) ($data['challenge'] ?? ''))
            || !in_array($data['origin'] ?? null, $this->config->webauthnOrigins, true)) {
            throw new PasskeyError(400, 'The passkey response does not match this site.');
        }
        return $raw;
    }

    /** rpIdHash, the required flags (UP, UV, and AT when registering) and a sane length. */
    private function checkAuthData(string $auth, int $flags): void
    {
        if (strlen($auth) < 37 || !hash_equals(hash('sha256', $this->config->rpId, true), substr($auth, 0, 32))) {
            throw new PasskeyError(400, 'The passkey response does not match this site.');
        }
        if ((ord($auth[32]) & $flags) !== $flags) {
            throw new PasskeyError(400, 'The passkey did not confirm the user.');
        }
        if ($flags === 0x45 && strlen($auth) < 55) {
            throw new PasskeyError(400, 'The passkey response is incomplete.');
        }
    }

    private static function decodeCbor(?string $data, bool $firstItemOnly = false): mixed
    {
        try {
            $offset = 0;
            return Cbor::decode($data ?? '', $offset);
        } catch (RuntimeException) {
            throw new PasskeyError(400, 'The passkey response could not be read.');
        }
    }
}
