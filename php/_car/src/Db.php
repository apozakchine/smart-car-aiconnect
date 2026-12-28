<?php
// SQLite storage: the cars, passkeys, challenges, spent approval tokens and idempotency results.
declare(strict_types=1);

namespace Car;

use PDO;

final class Db
{
    public readonly PDO $pdo;

    public function __construct(string $storageDir)
    {
        $this->pdo = new PDO('sqlite:' . $storageDir . '/car.sqlite', null, null, [
            PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
        ]);
        $this->pdo->exec('PRAGMA busy_timeout = 5000');
        $this->pdo->exec('PRAGMA journal_mode = WAL');
        $this->pdo->exec('CREATE TABLE IF NOT EXISTS cars (visitor TEXT PRIMARY KEY, state TEXT NOT NULL, touched INTEGER NOT NULL)');
        $this->pdo->exec('CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, visitor TEXT NOT NULL, pem TEXT NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL)');
        $this->pdo->exec('CREATE INDEX IF NOT EXISTS credentials_visitor ON credentials (visitor)');
        $this->pdo->exec('CREATE TABLE IF NOT EXISTS challenges (visitor TEXT NOT NULL, kind TEXT NOT NULL, challenge TEXT NOT NULL, tool TEXT, args_hash TEXT, expires INTEGER NOT NULL, PRIMARY KEY (visitor, kind))');
        $this->pdo->exec('CREATE TABLE IF NOT EXISTS spent (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)');
        $this->pdo->exec('CREATE TABLE IF NOT EXISTS idem (k TEXT PRIMARY KEY, response TEXT, expires INTEGER NOT NULL)');
        if (random_int(1, 50) === 1) {
            $this->sweep();
        }
    }

    private function sweep(): void
    {
        $now = Util::nowMs();
        foreach (['challenges', 'spent', 'idem'] as $table) {
            $this->pdo->prepare("DELETE FROM $table WHERE expires < ?")->execute([$now]);
        }
        $this->pdo->prepare('DELETE FROM cars WHERE touched < ?')->execute([$now - 30 * 86_400_000]);
    }
}
