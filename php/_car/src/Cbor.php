<?php
// A small CBOR reader: enough for WebAuthn attestation objects and COSE keys.
declare(strict_types=1);

namespace Car;

use RuntimeException;

final class Cbor
{
    /** Decodes one item starting at $offset and moves $offset past it. */
    public static function decode(string $data, int &$offset = 0): mixed
    {
        $initial = ord(self::take($data, $offset, 1));
        $major = $initial >> 5;
        $info = $initial & 31;
        if ($major === 7) {
            return match ($info) { 20 => false, 21 => true, 22, 23 => null, default => throw new RuntimeException('Unsupported CBOR simple value') };
        }
        $length = self::length($data, $offset, $info);
        switch ($major) {
            case 0:
                return $length;
            case 1:
                return -1 - $length;
            case 2:
            case 3:
                return self::take($data, $offset, $length);
            case 4:
                $list = [];
                for ($i = 0; $i < $length; $i++) {
                    $list[] = self::decode($data, $offset);
                }
                return $list;
            case 5:
                $map = [];
                for ($i = 0; $i < $length; $i++) {
                    $key = self::decode($data, $offset);
                    $map[is_int($key) ? $key : (string) $key] = self::decode($data, $offset);
                }
                return $map;
            default:
                throw new RuntimeException('Unsupported CBOR type');
        }
    }

    private static function length(string $data, int &$offset, int $info): int
    {
        if ($info < 24) {
            return $info;
        }
        $size = match ($info) { 24 => 1, 25 => 2, 26 => 4, 27 => 8, default => throw new RuntimeException('Unsupported CBOR length') };
        $value = 0;
        foreach (str_split(self::take($data, $offset, $size)) as $byte) {
            $value = ($value << 8) | ord($byte);
        }
        if ($value < 0 || $value > 1_000_000) {
            throw new RuntimeException('CBOR item too large');
        }
        return $value;
    }

    private static function take(string $data, int &$offset, int $count): string
    {
        if ($offset + $count > strlen($data)) {
            throw new RuntimeException('CBOR data ended early');
        }
        $chunk = substr($data, $offset, $count);
        $offset += $count;
        return $chunk;
    }
}
