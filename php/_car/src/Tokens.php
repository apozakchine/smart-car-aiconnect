<?php
// One time approval tokens: signed, bound to a tool, its arguments and a visitor, good for a short time, spent once.
declare(strict_types=1);

namespace Car;

use RuntimeException;

final class TokenError extends RuntimeException
{
    public function __construct(public readonly string $reason)
    {
        parent::__construct($reason);
    }
}

final class Tokens
{
    public const LIFETIME_MS = 120_000;

    public function __construct(private readonly Db $db, private readonly string $key)
    {
    }

    public function issue(string $tool, mixed $arguments, string $visitor): string
    {
        $payload = Util::b64u(json_encode([
            'i' => Util::b64u(random_bytes(12)),
            't' => $tool,
            'h' => Util::hashArguments($arguments),
            'v' => $visitor,
            'e' => Util::nowMs() + self::LIFETIME_MS,
        ]));
        return 'v1.' . $payload . '.' . Util::b64u(hash_hmac('sha256', 'v1.' . $payload, $this->key, true));
    }

    /**
     * Checks a token for this exact call and spends it. A token that fails a check is not spent, so one wrong call
     * cannot burn a right one. Reasons: malformed, signature, expired, tool, visitor, arguments, replayed.
     */
    public function verify(string $token, string $tool, mixed $arguments, string $visitor): void
    {
        $parts = explode('.', $token);
        if (count($parts) !== 3 || $parts[0] !== 'v1') {
            throw new TokenError('malformed');
        }
        $expected = Util::b64u(hash_hmac('sha256', 'v1.' . $parts[1], $this->key, true));
        if (!hash_equals($expected, $parts[2])) {
            throw new TokenError('signature');
        }
        $json = Util::unb64u($parts[1]);
        $claims = $json === null ? null : json_decode($json, true);
        if (!is_array($claims) || !isset($claims['i'], $claims['t'], $claims['h'], $claims['v'], $claims['e'])) {
            throw new TokenError('malformed');
        }
        if ((int) $claims['e'] <= Util::nowMs()) {
            throw new TokenError('expired');
        }
        if (!hash_equals((string) $claims['t'], $tool)) {
            throw new TokenError('tool');
        }
        if (!hash_equals((string) $claims['v'], $visitor)) {
            throw new TokenError('visitor');
        }
        if (!hash_equals((string) $claims['h'], Util::hashArguments($arguments))) {
            throw new TokenError('arguments');
        }
        // The primary key makes "spend" atomic, even for two requests at the same moment.
        $spend = $this->db->pdo->prepare('INSERT OR IGNORE INTO spent (id, expires) VALUES (?, ?)');
        $spend->execute([(string) $claims['i'], (int) $claims['e']]);
        if ($spend->rowCount() !== 1) {
            throw new TokenError('replayed');
        }
    }
}
