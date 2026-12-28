<?php
// Plain PHP tests (no framework): php tests/run.php
declare(strict_types=1);

require __DIR__ . '/../_car/src/App.php';

use Car\{Car, Cbor, Config, Db, Mcp, Tokens, Tools, Util};

$failed = 0;
$total = 0;
function check(string $name, bool $ok, string $detail = ''): void
{
    global $failed, $total;
    $total++;
    if (!$ok) {
        $failed++;
    }
    echo ($ok ? "ok   " : "FAIL ") . $name . ($ok || $detail === '' ? '' : "  ($detail)") . "\n";
}
function body(array $result): array
{
    return json_decode($result['content'][0]['text'], true);
}

$dir = sys_get_temp_dir() . '/car-test-' . bin2hex(random_bytes(4));
mkdir($dir);
putenv('CAR_STORAGE=' . $dir);
$config = Config::load(__DIR__ . '/../_car', 'localhost', false);
$db = new Db($config->storageDir);
$car = new Car($db);
$tokens = new Tokens($db, $config->approvalKey);
$tools = new Tools($car, $tokens, $db);
$mcp = new Mcp($tools);
$T = Tools::APPROVAL_TOKEN_META;
$K = Tools::IDEMPOTENCY_KEY_META;

// --- helpers
check('base64url round trip', Util::unb64u(Util::b64u("\xfb\xff\xfe\x00\x10>?")) === "\xfb\xff\xfe\x00\x10>?");
check('canonical json: key order and 10.0 vs 10', Util::hashArguments(['b' => 10.0, 'a' => 'x']) === Util::hashArguments(['a' => 'x', 'b' => 10]));
check('canonical json: different values differ', Util::hashArguments(['zone' => 'trunk']) !== Util::hashArguments(['zone' => 'all']));
$offset = 0;
$cbor = Cbor::decode(hex2bin('a301626f6b02f50320'), $offset);
check('cbor map with negative int and bool', $cbor === [1 => 'ok', 2 => true, 3 => -1], json_encode($cbor));

// --- telemetry and climate
$t = $tools->call('get_vehicle_telemetry', [], 'v1');
check('telemetry needs no approval', empty($t['isError']) && body($t)['doors'] === 'locked' && body($t)['trunk'] === 'locked');
$c = $tools->call('set_climate_control', ['targetTemp' => 23, 'enabled' => true], 'v1');
check('climate changes without a token', body($c)['climate'] === ['enabled' => true, 'targetTempC' => 23]);
check('climate validates the range', !empty($tools->call('set_climate_control', ['targetTemp' => 40, 'enabled' => true], 'v1')['isError']));

// --- critical tools
$r = $tools->call('unlock_doors', ['zone' => 'trunk'], 'v1');
check('unlock without a token is refused', !empty($r['isError']) && body($r)['code'] === 'approval_required' && body($r)['status'] === 403);
check('...and changes nothing', body($tools->call('get_vehicle_telemetry', [], 'v1'))['trunk'] === 'locked');

$args = ['zone' => 'trunk'];
$token = $tokens->issue('unlock_doors', $args, 'v1');
$first = $tools->call('unlock_doors', $args, 'v1', [$T => $token]);
check('valid token unlocks the trunk only', empty($first['isError']) && body($tools->call('get_vehicle_telemetry', [], 'v1'))['trunk'] === 'unlocked' && body($tools->call('get_vehicle_telemetry', [], 'v1'))['doors'] === 'locked');
$again = $tools->call('unlock_doors', $args, 'v1', [$T => $token]);
check('the same token again is replayed', !empty($again['isError']) && body($again)['code'] === 'replayed');

$token = $tokens->issue('unlock_doors', ['zone' => 'trunk'], 'v1');
check('other arguments: refused', body($tools->call('unlock_doors', ['zone' => 'all'], 'v1', [$T => $token]))['code'] === 'arguments');
check('other tool: refused', body($tools->call('start_engine', ['durationMinutes' => 5], 'v1', [$T => $token]))['code'] === 'tool');
check('other visitor: refused', body($tools->call('unlock_doors', ['zone' => 'trunk'], 'v2', [$T => $token]))['code'] === 'visitor');
check('wrong attempts did not spend the token', empty($tools->call('unlock_doors', ['zone' => 'trunk'], 'v1', [$T => $token])['isError']));
check('garbage token: malformed', body($tools->call('unlock_doors', ['zone' => 'all'], 'v1', [$T => 'abc']))['code'] === 'malformed');
check('forged signature: refused', body($tools->call('unlock_doors', ['zone' => 'all'], 'v1', [$T => 'v1.' . Util::b64u('{}') . '.' . Util::b64u('x')]))['code'] === 'signature');

$exp = $tokens->issue('start_engine', ['durationMinutes' => 10], 'v1');
Util::$fixedNow = Util::nowMs() + Tokens::LIFETIME_MS + 1000;
check('expired token is refused', body($tools->call('start_engine', ['durationMinutes' => 10], 'v1', [$T => $exp]))['code'] === 'expired');
Util::$fixedNow = null;

// --- idempotency
$a = ['durationMinutes' => 10];
$meta = [$T => $tokens->issue('start_engine', $a, 'v3'), $K => 'k-1'];
$r1 = $tools->call('start_engine', $a, 'v3', $meta);
$r2 = $tools->call('start_engine', $a, 'v3', $meta);
check('same key: the second copy gets the first answer', empty($r1['isError']) && $r1 === $r2);
check('engine runs and reports its end', body($r1)['engine'] === 'running' && strtotime(body($r1)['endsAt']) > time() + 590);
$r3 = $tools->call('start_engine', $a, 'v3', [$T => $meta[$T], $K => 'k-2']);
check('same token, new key: a new call, replayed', body($r3)['code'] === 'replayed');
$refused = $tools->call('unlock_doors', ['zone' => 'trunk'], 'v4', [$K => 'k']);
$okay = $tools->call('unlock_doors', ['zone' => 'trunk'], 'v4', [$T => $tokens->issue('unlock_doors', ['zone' => 'trunk'], 'v4'), $K => 'k']);
check('a refused copy is not remembered', !empty($refused['isError']) && empty($okay['isError']));
check('extra keys in arguments do not break approval', empty($tools->call('unlock_doors', ['zone' => 'all', 'aiconnect_changes_data' => true], 'v5', [$T => $tokens->issue('unlock_doors', ['zone' => 'all'], 'v5')])['isError']));

// --- MCP protocol
[$s, $init] = $mcp->handle(['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize', 'params' => ['protocolVersion' => '2025-06-18']], 'v1');
check('initialize', $s === 200 && $init['result']['serverInfo']['name'] === 'smart-car' && isset($init['result']['capabilities']['tools']));
[$s, $none] = $mcp->handle(['jsonrpc' => '2.0', 'method' => 'notifications/initialized'], 'v1');
check('notification gets 202 and no body', $s === 202 && $none === null);
[$s, $list] = $mcp->handle(['jsonrpc' => '2.0', 'id' => 2, 'method' => 'tools/list'], 'v1');
$names = array_column($list['result']['tools'], 'name');
sort($names);
check('tools/list has the four tools', $names === ['get_vehicle_telemetry', 'set_climate_control', 'start_engine', 'unlock_doors']);
$byName = array_column($list['result']['tools'], null, 'name');
check('annotations: telemetry read only, unlock not', $byName['get_vehicle_telemetry']['annotations']['readOnlyHint'] === true && $byName['unlock_doors']['annotations']['readOnlyHint'] === false);
check('empty properties encode as an object', str_contains(json_encode($list), '"properties":{}'));
[$s, $call] = $mcp->handle(['jsonrpc' => '2.0', 'id' => 3, 'method' => 'tools/call', 'params' => ['name' => 'get_vehicle_telemetry', 'arguments' => new stdClass()]], 'v1');
check('tools/call', $s === 200 && isset($call['result']['content'][0]['text']));
[$s, $unk] = $mcp->handle(['jsonrpc' => '2.0', 'id' => 4, 'method' => 'nope'], 'v1');
check('unknown method is an error', isset($unk['error']) && $unk['error']['code'] === -32601);

// cleanup
foreach (glob($dir . '/*') ?: [] as $f) {
    @unlink($f);
}
@rmdir($dir);
echo "\n$total checks, $failed failed\n";
exit($failed === 0 ? 0 : 1);
