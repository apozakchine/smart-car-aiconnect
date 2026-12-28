<?php
// Routes, CORS and the visitor cookie. The same endpoints as the Node server (server/src/app.ts).
declare(strict_types=1);

namespace Car;

use Throwable;

foreach (['Util', 'Cbor', 'Config', 'Db', 'Car', 'Tokens', 'Tools', 'Mcp', 'Passkeys'] as $file) {
    require_once __DIR__ . '/' . $file . '.php';
}

final class App
{
    private const COOKIE = 'car_visitor';

    public static function run(string $home, string $webRoot = ''): void
    {
        $https = (($_SERVER['HTTPS'] ?? '') !== '' && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
        try {
            $config = Config::load($home, $_SERVER['HTTP_HOST'] ?? 'localhost', $https);
            $db = new Db($config->storageDir);
        } catch (Throwable $e) {
            error_log('Smart Car setup failed: ' . $e->getMessage());
            self::json(500, ['error' => 'The server could not start. Check that _car/storage is writable and that PDO SQLite is enabled.']);
            return;
        }
        $app = new self($config, $db, $https, $webRoot);
        try {
            $app->dispatch();
        } catch (Throwable $e) {
            error_log('Smart Car error: ' . $e->getMessage());
            self::json(500, ['error' => 'Internal error']);
        }
    }

    private Car $car;
    private Tokens $tokens;
    private Passkeys $passkeys;
    private Tools $tools;
    private Mcp $mcp;
    private string $visitor = '';

    private function __construct(private readonly Config $config, private readonly Db $db, private readonly bool $https, private readonly string $webRoot = '')
    {
        $this->car = new Car($db);
        $this->tokens = new Tokens($db, $config->approvalKey);
        $this->passkeys = new Passkeys($config, $db, $this->tokens);
        $this->tools = new Tools($this->car, $this->tokens, $db);
        $this->mcp = new Mcp($this->tools);
    }

    private function dispatch(): void
    {
        $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
        $path = rtrim((string) parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH), '/') ?: '/';

        if ($path === '/.well-known/apple-app-site-association') {
            if ($this->config->appleAppId === null) {
                self::json(404, ['error' => 'Set APPLE_APP_ID (TEAMID.bundle.id) in _car/config.php to publish this file.']);
                return;
            }
            self::json(200, ['webcredentials' => ['apps' => [$this->config->appleAppId]]]);
            return;
        }
        if (!str_starts_with($path, '/api/')) {
            // The web app's page, for hosts that send every unknown address here (and for php -S).
            $page = $this->webRoot . '/index.html';
            if (in_array($method, ['GET', 'HEAD'], true) && !str_starts_with($path, '/.well-known/') && $this->webRoot !== '' && is_file($page)) {
                header('Content-Type: text/html; charset=utf-8');
                readfile($page);
                return;
            }
            self::json(404, ['error' => 'Not found']);
            return;
        }
        if (!$this->cors($method)) {
            return;
        }
        $this->identifyVisitor();

        $body = null;
        if ($method === 'POST') {
            $raw = file_get_contents('php://input') ?: '';
            $body = $raw === '' ? [] : json_decode($raw, true);
        }

        try {
            switch ($method . ' ' . $path) {
                case 'GET /api/health':
                    self::json(200, ['ok' => true, 'checks' => [
                        'pdo_sqlite' => extension_loaded('pdo_sqlite'),
                        'openssl' => extension_loaded('openssl'),
                        'storage_writable' => is_writable($this->config->storageDir),
                    ]]);
                    return;
                case 'GET /api/session':
                    $this->adoptVisitor();
                    self::json(200, ['visitorId' => $this->visitor, 'hasPasskey' => $this->passkeys->hasPasskey($this->visitor)]);
                    return;
                case 'GET /api/car':
                    self::json(200, $this->car->telemetry($this->visitor));
                    return;
                case 'POST /api/webauthn/register/options':
                    self::json(200, $this->passkeys->registrationOptions($this->visitor));
                    return;
                case 'POST /api/webauthn/register/verify':
                    $this->passkeys->verifyRegistration($this->visitor, is_array($body) ? ($body['response'] ?? null) : null);
                    self::json(200, ['ok' => true]);
                    return;
                case 'POST /api/webauthn/challenge':
                    [$tool, $args] = self::callOf($body);
                    self::json(200, $this->passkeys->authenticationOptions($this->visitor, $tool, $args));
                    return;
                case 'POST /api/webauthn/verify':
                    [$tool, $args] = self::callOf($body);
                    self::json(200, ['approvalToken' => $this->passkeys->approve($this->visitor, $body['response'] ?? null, $tool, $args)]);
                    return;
                case 'POST /api/mcp':
                    $this->serveMcp($body);
                    return;
                case 'GET /api/mcp':
                case 'DELETE /api/mcp':
                    header('Allow: POST');
                    self::json(405, ['jsonrpc' => '2.0', 'error' => ['code' => -32000, 'message' => 'Method not allowed.'], 'id' => null]);
                    return;
            }
        } catch (PasskeyError $e) {
            self::json($e->status, ['error' => $e->getMessage()]);
            return;
        }
        self::json(404, ['error' => 'Not found']);
    }

    /** @return array{0:string,1:array} */
    private static function callOf(mixed $body): array
    {
        $call = is_array($body) ? ($body['call'] ?? null) : null;
        if (!is_array($call) || !is_string($call['name'] ?? null) || !is_array($call['arguments'] ?? null)) {
            throw new PasskeyError(400, 'Send { call: { name, arguments } }.');
        }
        return [$call['name'], $call['arguments']];
    }

    private function serveMcp(mixed $body): void
    {
        [$status, $payload] = $this->mcp->handle($body, $this->visitor);
        if ($payload === null) {
            http_response_code($status);
            return;
        }
        $json = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
        http_response_code($status);
        header('Cache-Control: no-store');
        // The same answer format as the Node server (the MCP SDK answers with one SSE message when the client accepts it).
        if (stripos($_SERVER['HTTP_ACCEPT'] ?? '', 'text/event-stream') !== false) {
            header('Content-Type: text/event-stream');
            echo "event: message\ndata: " . $json . "\n\n";
            return;
        }
        header('Content-Type: application/json; charset=utf-8');
        echo $json;
    }

    /** CORS as AI Connect asks for it. Returns false when the request is already answered. */
    private function cors(string $method): bool
    {
        $origin = $_SERVER['HTTP_ORIGIN'] ?? null;
        if ($origin !== null) {
            if (!in_array($origin, $this->config->allowedOrigins, true)) {
                self::json(403, ['error' => 'Origin not allowed']);
                return false;
            }
            header('Access-Control-Allow-Origin: ' . $origin);
            header('Access-Control-Allow-Credentials: true');
            header('Vary: Origin');
            header('Access-Control-Expose-Headers: mcp-session-id');
        }
        if ($method === 'OPTIONS') {
            header('Access-Control-Allow-Methods: GET, POST, OPTIONS');
            header('Access-Control-Allow-Headers: ' . ($_SERVER['HTTP_ACCESS_CONTROL_REQUEST_HEADERS'] ?? 'content-type, mcp-session-id, mcp-method, mcp-name'));
            header('Access-Control-Max-Age: 600');
            http_response_code(204);
            return false;
        }
        return true;
    }

    private function identifyVisitor(): void
    {
        $id = $_COOKIE[self::COOKIE] ?? '';
        if (preg_match('/^[0-9a-f]{32}$/', $id) !== 1) {
            $id = bin2hex(random_bytes(16));
            $this->setCookie($id);
        }
        $this->visitor = $id;
    }

    /** The iOS app may pass the visitor id it keeps (?visitor=<32 hex>). Demo identity, not authentication. */
    private function adoptVisitor(): void
    {
        $wanted = $_GET['visitor'] ?? '';
        if (is_string($wanted) && preg_match('/^[0-9a-f]{32}$/', $wanted) === 1 && $wanted !== $this->visitor) {
            $this->visitor = $wanted;
            $this->setCookie($wanted);
        }
    }

    private function setCookie(string $id): void
    {
        setcookie(self::COOKIE, $id, ['expires' => time() + 31_536_000, 'path' => '/', 'secure' => $this->https, 'httponly' => true, 'samesite' => 'Lax']);
    }

    private static function json(int $status, mixed $data): void
    {
        http_response_code($status);
        header('Content-Type: application/json; charset=utf-8');
        header('Cache-Control: no-store');
        echo json_encode($data, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_PRESERVE_ZERO_FRACTION);
    }
}
