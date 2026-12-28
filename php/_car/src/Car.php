<?php
// The demo car, one per visitor, kept in SQLite. Mirrors server/src/carState.ts.
declare(strict_types=1);

namespace Car;

final class Car
{
    private const COOL_RATE_C_PER_MIN = 0.5;

    public function __construct(private readonly Db $db)
    {
    }

    private static function fresh(): array
    {
        return [
            'batteryPercent' => 78,
            'cabinTempC' => 12.0,
            'doors' => 'locked',
            'trunk' => 'locked',
            'engine' => 'off',
            'engineEndsAt' => null,
            'climate' => ['enabled' => false, 'targetTempC' => 21],
            'location' => ['lat' => 55.7558, 'lon' => 37.6173, 'label' => 'Moscow, Red Square (mock)'],
        ];
    }

    /** The visitor's car, settled to the current time. */
    public function get(string $visitor): array
    {
        $now = Util::nowMs();
        $row = $this->db->pdo->prepare('SELECT state, touched FROM cars WHERE visitor = ?');
        $row->execute([$visitor]);
        $found = $row->fetch();
        $car = $found ? json_decode($found['state'], true) : self::fresh();
        $since = $found ? (int) $found['touched'] : $now;

        if ($car['engine'] === 'running' && $car['engineEndsAt'] !== null && $now >= $car['engineEndsAt']) {
            $car['engine'] = 'off';
            $car['engineEndsAt'] = null;
        }
        if ($car['climate']['enabled']) {
            $step = self::COOL_RATE_C_PER_MIN * (($now - $since) / 60000);
            $gap = $car['climate']['targetTempC'] - $car['cabinTempC'];
            $move = ($gap <=> 0) * min(abs($gap), $step);
            $car['cabinTempC'] = round($car['cabinTempC'] + $move, 1);
        }
        return $car;
    }

    public function save(string $visitor, array $car): void
    {
        // INSERT OR REPLACE, not "ON CONFLICT ... DO UPDATE": that needs SQLite 3.24, and some hosts still run 3.7.
        $this->db->pdo->prepare('INSERT OR REPLACE INTO cars (visitor, state, touched) VALUES (?, ?, ?)')
            ->execute([$visitor, json_encode($car), Util::nowMs()]);
    }

    /** What get_vehicle_telemetry and /api/car return. */
    public function telemetry(string $visitor): array
    {
        $car = $this->get($visitor);
        $this->save($visitor, $car);
        $car['engineEndsAtIso'] = $car['engineEndsAt'] !== null
            ? gmdate('Y-m-d\TH:i:s', intdiv((int) $car['engineEndsAt'], 1000)) . sprintf('.%03dZ', ((int) $car['engineEndsAt']) % 1000)
            : null;
        return $car;
    }
}
