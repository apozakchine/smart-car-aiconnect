<?php
// Copy this file to config.php and edit. Every value is optional: the defaults are worked out from the address the
// page is opened on. Environment variables with the same meaning (WEBAUTHN_RP_ID, ...) override this file.
return [
    // The host name passkeys are bound to, without https:// . Default: the request's host.
    // 'rp_id' => 'carassist.example.com',

    // Origins a passkey may come from. Default: https://<rp_id>
    // 'origins' => ['https://carassist.example.com'],

    // Origins allowed to call the API from another site. Default: the same as 'origins'.
    // 'allowed_origins' => ['https://carassist.example.com'],

    // 64 or more hex characters; signs approval tokens. Default: a key created once and kept in storage/approval.key.
    // 'approval_key' => '',

    // The iOS app id as TEAMID.bundle.id. When set, /.well-known/apple-app-site-association is published.
    // 'apple_app_id' => 'ABCDE12345.com.apozakshin.aiconnect.car.test',

    // Where the database lives. Default: _car/storage (keep it unreachable from the web).
    // 'storage_dir' => '/path/outside/the/web/root/car-storage',
];
