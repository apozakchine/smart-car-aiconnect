<?php
// Small helpers: base64url, canonical JSON, the clock.
declare(strict_types=1);

namespace Car;

final class Util
{
    /** Overridable in tests. */
    public static ?int $fixedNow = null;

    public static function nowMs(): int
    {
        return self::$fixedNow ?? (int) floor(microtime(true) * 1000);
    }

    public static function b64u(string $bytes): string
    {
        return rtrim(strtr(base64_encode($bytes), '+/', '-_'), '=');
    }

    public static function unb64u(string $text): ?string
    {
        if ($text === '' || preg_match('/^[A-Za-z0-9_-]+$/', $text) !== 1) {
            return $text === '' ? '' : null;
        }
        $decoded = base64_decode(strtr($text, '-_', '+/') . str_repeat('=', (4 - strlen($text) % 4) % 4), true);
        return $decoded === false ? null : $decoded;
    }

    /** JSON with sorted keys and whole numbers as integers, so equal arguments always hash the same. */
    public static function canonicalJson(mixed $value): string
    {
        return json_encode(self::canonical($value), JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION) ?: 'null';
    }

    private static function canonical(mixed $value): mixed
    {
        if (is_float($value) && is_finite($value) && floor($value) === $value && abs($value) < 1e15) {
            return (int) $value;
        }
        if (is_array($value)) {
            if (array_is_list($value)) {
                return array_map([self::class, 'canonical'], $value);
            }
            ksort($value, SORT_STRING);
            $out = [];
            foreach ($value as $k => $v) {
                $out[(string) $k] = self::canonical($v);
            }
            return (object) $out;
        }
        return $value;
    }

    public static function hashArguments(mixed $arguments): string
    {
        return hash('sha256', self::canonicalJson($arguments));
    }
}
