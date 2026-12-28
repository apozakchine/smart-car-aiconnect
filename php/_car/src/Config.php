<?php
// Settings. Environment variables win, then _car/config.php, then values worked out from the request.
declare(strict_types=1);

namespace Car;

final class Config
{
    /** @param string[] $webauthnOrigins @param string[] $allowedOrigins */
    public function __construct(
        public readonly string $rpId,
        public readonly string $rpName,
        public readonly array $webauthnOrigins,
        public readonly array $allowedOrigins,
        public readonly string $approvalKey,
        public readonly ?string $appleAppId,
        public readonly string $storageDir,
    ) {
    }

    public static function load(string $home, ?string $host = null, bool $https = true): self
    {
        $file = is_file($home . '/config.php') ? (require $home . '/config.php') : [];
        $pick = static fn (string $env, string $key, mixed $default = null): mixed =>
            (getenv($env) !== false && getenv($env) !== '') ? getenv($env) : ($file[$key] ?? $default);
        $list = static fn (mixed $v): array => is_array($v) ? array_values($v)
            : array_values(array_filter(array_map('trim', explode(',', (string) $v))));

        $host = preg_replace('/:\d+$/', '', strtolower((string) ($host ?? 'localhost')));
        $rpId = (string) $pick('WEBAUTHN_RP_ID', 'rp_id', $host);
        $origins = $list($pick('WEBAUTHN_ORIGINS', 'origins', ($https ? 'https://' : 'http://') . $rpId));
        $allowed = $list($pick('ALLOWED_ORIGINS', 'allowed_origins', $origins));

        $storage = (string) $pick('CAR_STORAGE', 'storage_dir', $home . '/storage');
        if (!is_dir($storage)) {
            @mkdir($storage, 0775, true);
        }
        return new self($rpId, 'Smart Car Assistant', $origins, $allowed, self::approvalKey($pick('APPROVAL_KEY', 'approval_key'), $storage),
            ($apple = $pick('APPLE_APP_ID', 'apple_app_id')) ? (string) $apple : null, $storage);
    }

    /** The key that signs approval tokens: from settings, or made once and kept in storage/approval.key. */
    private static function approvalKey(mixed $configured, string $storage): string
    {
        if (is_string($configured) && strlen($configured) >= 64 && ctype_xdigit($configured)) {
            return (string) hex2bin($configured);
        }
        $path = $storage . '/approval.key';
        if (is_file($path) && strlen((string) file_get_contents($path)) === 32) {
            return (string) file_get_contents($path);
        }
        $key = random_bytes(32);
        file_put_contents($path, $key, LOCK_EX);
        @chmod($path, 0600);
        return $key;
    }
}
