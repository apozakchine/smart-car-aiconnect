<?php
// The four MCP tools. unlock_doors and start_engine need a one time approval token and run once per idempotency key.
declare(strict_types=1);

namespace Car;

final class Tools
{
    public const APPROVAL_TOKEN_META = 'app.tensorpass/approvalToken';
    public const IDEMPOTENCY_KEY_META = 'app.tensorpass/idempotencyKey';
    /** Tools a passkey may approve. */
    public const VERIFIED = ['unlock_doors', 'start_engine'];

    public function __construct(private readonly Car $car, private readonly Tokens $tokens, private readonly Db $db)
    {
    }

    public static function exists(string $name): bool
    {
        return in_array($name, ['get_vehicle_telemetry', 'set_climate_control', 'unlock_doors', 'start_engine'], true);
    }

    /** The definitions tools/list returns. */
    public static function definitions(): array
    {
        $schema = static fn (array $props, array $required) => [
            'type' => 'object',
            'properties' => $props === [] ? new \stdClass() : $props,
            'required' => $required,
            'additionalProperties' => false,
            '$schema' => 'http://json-schema.org/draft-07/schema#',
        ];
        return [
            [
                'name' => 'get_vehicle_telemetry',
                'title' => 'Vehicle status',
                'description' => 'Read the car: battery or fuel percent, cabin temperature, doors, trunk, engine and location.',
                'inputSchema' => $schema([], []),
                'annotations' => ['readOnlyHint' => true],
            ],
            [
                'name' => 'set_climate_control',
                'title' => 'Climate control',
                'description' => 'Turn the cabin climate control on or off and set the target temperature (16 to 28 °C).',
                'inputSchema' => $schema([
                    'targetTemp' => ['type' => 'number', 'minimum' => 16, 'maximum' => 28, 'description' => 'Target cabin temperature in °C, 16 to 28'],
                    'enabled' => ['type' => 'boolean', 'description' => 'Turn the climate control on or off'],
                ], ['targetTemp', 'enabled']),
                'annotations' => ['readOnlyHint' => false, 'destructiveHint' => false],
            ],
            [
                'name' => 'unlock_doors',
                'title' => 'Unlock doors or trunk',
                'description' => 'Unlock all doors or only the trunk. Needs the owner to confirm with a passkey.',
                'inputSchema' => $schema([
                    'zone' => ['type' => 'string', 'enum' => ['all', 'trunk'], 'description' => "'all' unlocks the doors, 'trunk' unlocks only the trunk"],
                ], ['zone']),
                'annotations' => ['readOnlyHint' => false, 'destructiveHint' => false, 'idempotentHint' => false],
            ],
            [
                'name' => 'start_engine',
                'title' => 'Start engine',
                'description' => 'Start the engine to warm up or cool down the cabin for 5 to 20 minutes. Needs a passkey.',
                'inputSchema' => $schema([
                    'durationMinutes' => ['type' => 'integer', 'minimum' => 5, 'maximum' => 20, 'description' => 'How long the engine runs, 5 to 20 minutes'],
                ], ['durationMinutes']),
                'annotations' => ['readOnlyHint' => false, 'destructiveHint' => false, 'idempotentHint' => false],
            ],
        ];
    }

    /**
     * Keeps only the arguments a tool defines, as whole numbers where they are whole. The passkey step and the tool
     * both hash this form, so extra keys a client adds cannot make an approval miss its call.
     */
    public static function normalizeArgs(string $tool, mixed $args): array
    {
        $args = is_array($args) ? $args : [];
        $keys = ['get_vehicle_telemetry' => [], 'set_climate_control' => ['targetTemp', 'enabled'], 'unlock_doors' => ['zone'], 'start_engine' => ['durationMinutes']][$tool] ?? [];
        return array_intersect_key($args, array_flip($keys));
    }

    /** Returns an error text, or null when the arguments are valid. */
    private static function invalid(string $tool, array $args): ?string
    {
        $isNumber = static fn ($v) => (is_int($v) || is_float($v)) && is_finite((float) $v);
        switch ($tool) {
            case 'set_climate_control':
                if (!isset($args['targetTemp']) || !$isNumber($args['targetTemp']) || $args['targetTemp'] < 16 || $args['targetTemp'] > 28) {
                    return 'targetTemp must be a number from 16 to 28';
                }
                if (!isset($args['enabled']) || !is_bool($args['enabled'])) {
                    return 'enabled must be true or false';
                }
                return null;
            case 'unlock_doors':
                return isset($args['zone']) && in_array($args['zone'], ['all', 'trunk'], true) ? null : "zone must be 'all' or 'trunk'";
            case 'start_engine':
                $m = $args['durationMinutes'] ?? null;
                return $isNumber($m) && floor((float) $m) == $m && $m >= 5 && $m <= 20 ? null : 'durationMinutes must be a whole number from 5 to 20';
            default:
                return null;
        }
    }

    private static function ok(mixed $value): array
    {
        return ['content' => [['type' => 'text', 'text' => json_encode($value, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION)]]];
    }

    public static function forbidden(string $code, string $message): array
    {
        return ['isError' => true, 'content' => [['type' => 'text', 'text' => json_encode(['status' => 403, 'error' => 'Forbidden', 'code' => $code, 'message' => $message])]]];
    }

    private static function failed(string $message): array
    {
        return ['isError' => true, 'content' => [['type' => 'text', 'text' => 'Invalid arguments: ' . $message]]];
    }

    public function call(string $tool, mixed $rawArgs, string $visitor, array $meta = []): array
    {
        $args = self::normalizeArgs($tool, $rawArgs);
        if (($problem = self::invalid($tool, $args)) !== null) {
            return self::failed($problem);
        }
        switch ($tool) {
            case 'get_vehicle_telemetry':
                return self::ok($this->car->telemetry($visitor));
            case 'set_climate_control':
                $car = $this->car->get($visitor);
                $car['climate'] = ['enabled' => $args['enabled'], 'targetTempC' => $args['targetTemp'] + 0];
                $this->car->save($visitor, $car);
                return self::ok(['climate' => $car['climate'], 'cabinTempC' => $car['cabinTempC']]);
            default:
                return $this->guarded($tool, $args, $visitor, $meta);
        }
    }

    /**
     * Runs a critical action once. The idempotency key comes first, because the first copy of a call spends the
     * approval token and a later copy would read as "replayed" if it reached the verifier.
     */
    private function guarded(string $tool, array $args, string $visitor, array $meta): array
    {
        $key = $meta[self::IDEMPOTENCY_KEY_META] ?? null;
        if (!is_string($key) || $key === '') {
            return $this->execute($tool, $args, $visitor, $meta);
        }
        $scope = $visitor . ':' . $tool . ':' . Util::hashArguments($args) . ':' . $key;
        $pdo = $this->db->pdo;
        $claim = $pdo->prepare('INSERT OR IGNORE INTO idem (k, response, expires) VALUES (?, NULL, ?)');
        $claim->execute([$scope, Util::nowMs() + 600_000]);
        if ($claim->rowCount() === 1) {
            $result = $this->execute($tool, $args, $visitor, $meta);
            if (empty($result['isError'])) {
                $pdo->prepare('UPDATE idem SET response = ? WHERE k = ?')->execute([json_encode($result), $scope]);
            } else {
                // A refused copy is not remembered, so a later, properly approved call with the same key can run.
                $pdo->prepare('DELETE FROM idem WHERE k = ?')->execute([$scope]);
            }
            return $result;
        }
        // Another copy is running or has finished: wait for its answer and share it.
        for ($i = 0; $i < 100; $i++) {
            $row = $pdo->prepare('SELECT response FROM idem WHERE k = ?');
            $row->execute([$scope]);
            $found = $row->fetch();
            if ($found === false) {
                return $this->guarded($tool, $args, $visitor, $meta); // the first copy was refused and forgotten
            }
            if ($found['response'] !== null) {
                return json_decode($found['response'], true);
            }
            usleep(50_000);
        }
        return self::forbidden('busy', 'The same action is still running. Try again.');
    }

    private function execute(string $tool, array $args, string $visitor, array $meta): array
    {
        $token = $meta[self::APPROVAL_TOKEN_META] ?? null;
        if (!is_string($token) || $token === '') {
            return self::forbidden('approval_required', 'This action needs the owner to confirm with a passkey.');
        }
        try {
            $this->tokens->verify($token, $tool, $args, $visitor);
        } catch (TokenError $e) {
            return self::forbidden($e->reason, 'The approval was refused: ' . $e->reason . '.');
        }
        $car = $this->car->get($visitor);
        if ($tool === 'unlock_doors') {
            if ($args['zone'] === 'trunk') {
                $car['trunk'] = 'unlocked';
            } else {
                $car['doors'] = 'unlocked';
            }
            $this->car->save($visitor, $car);
            return self::ok(['zone' => $args['zone'], 'doors' => $car['doors'], 'trunk' => $car['trunk']]);
        }
        $minutes = (int) $args['durationMinutes'];
        $car['engine'] = 'running';
        $car['engineEndsAt'] = Util::nowMs() + $minutes * 60000;
        $car['climate']['enabled'] = true;
        $this->car->save($visitor, $car);
        $ends = (int) $car['engineEndsAt'];
        return self::ok([
            'engine' => 'running',
            'durationMinutes' => $minutes,
            'endsAt' => gmdate('Y-m-d\TH:i:s', intdiv($ends, 1000)) . sprintf('.%03dZ', $ends % 1000),
            'targetTempC' => $car['climate']['targetTempC'],
            'cabinTempC' => $car['cabinTempC'],
        ]);
    }
}
