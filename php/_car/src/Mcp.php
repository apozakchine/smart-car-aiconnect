<?php
// A minimal MCP server over Streamable HTTP, stateless: initialize, ping, tools/list, tools/call.
declare(strict_types=1);

namespace Car;

final class Mcp
{
    public function __construct(private readonly Tools $tools)
    {
    }

    /**
     * @param mixed $body the decoded JSON-RPC body (one message, or a list of them)
     * @return array{0:int,1:mixed} the HTTP status and the payload to send (null for no body)
     */
    public function handle(mixed $body, string $visitor): array
    {
        if (!is_array($body)) {
            return [400, self::error(null, -32700, 'Parse error')];
        }
        if (array_is_list($body) && $body !== []) {
            $replies = array_values(array_filter(array_map(fn ($m) => $this->one($m, $visitor), $body)));
            return $replies === [] ? [202, null] : [200, $replies];
        }
        $reply = $this->one($body, $visitor);
        return $reply === null ? [202, null] : [200, $reply];
    }

    private function one(mixed $message, string $visitor): ?array
    {
        if (!is_array($message) || ($message['jsonrpc'] ?? null) !== '2.0' || !isset($message['method'])) {
            return isset($message['id']) ? self::error($message['id'], -32600, 'Invalid Request') : null;
        }
        $id = $message['id'] ?? null;
        $params = is_array($message['params'] ?? null) ? $message['params'] : [];
        $isNotification = !array_key_exists('id', $message);
        if ($isNotification) {
            return null; // notifications/initialized, notifications/cancelled, ... need no answer
        }
        switch ($message['method']) {
            case 'initialize':
                return self::result($id, [
                    'protocolVersion' => is_string($params['protocolVersion'] ?? null) ? $params['protocolVersion'] : '2025-06-18',
                    'capabilities' => ['tools' => ['listChanged' => false]],
                    'serverInfo' => ['name' => 'smart-car', 'version' => '0.1.0'],
                ]);
            case 'ping':
                return self::result($id, new \stdClass());
            case 'tools/list':
                return self::result($id, ['tools' => Tools::definitions()]);
            case 'tools/call':
                $name = $params['name'] ?? null;
                if (!is_string($name) || !Tools::exists($name)) {
                    return self::error($id, -32602, 'Unknown tool');
                }
                $meta = is_array($params['_meta'] ?? null) ? $params['_meta'] : [];
                return self::result($id, $this->tools->call($name, $params['arguments'] ?? [], $visitor, $meta));
            default:
                return self::error($id, -32601, 'Method not found');
        }
    }

    private static function result(mixed $id, mixed $result): array
    {
        return ['jsonrpc' => '2.0', 'id' => $id, 'result' => $result];
    }

    private static function error(mixed $id, int $code, string $message): array
    {
        return ['jsonrpc' => '2.0', 'id' => $id, 'error' => ['code' => $code, 'message' => $message]];
    }
}
