<?php
/*
 * Shared helpers for Maillo's server files (update.php, ai.php, session.php, config.php).
 * Settings come from maillo-config.php.
 * authorize() accepts a request only if it carries a Google access token issued to
 * this install's OAuth client, for an allowed account.
 */
declare(strict_types=1);

if (realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    http_response_code(404);
    exit;
}

// Answers are JSON: a PHP warning or deprecation notice printed before them (hosts often have
// display_errors on) would make them unreadable. Errors still go to the server's error log.
ini_set('display_errors', '0');
ini_set('log_errors', '1');

function out(int $code, array $data): void
{
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_SLASHES);
    exit;
}

/**
 * When Google or GitHub fails, answer 424, never 502 or 504: Cloudflare (often in front of
 * installs) swaps a 502/504 for its own error page, and the browser loses the reason.
 */
function fail(int $code, string $error, array $extra = []): void
{
    out($code, ['ok' => false, 'error' => $error] + $extra);
}

const CONFIG_FILE = 'maillo-config.php';
const FEATURES = ['calendar', 'tasks', 'notes', 'ai', 'contactPhotos', 'staySignedIn', 'syncSettings', 'stickies', 'snippets', 'push', 'betternote'];

/** A Pub/Sub topic's full name (projects/…/topics/…), or '' when it isn't one. */
function push_topic(string $t): string
{
    $t = trim($t);
    return preg_match('#^projects/[a-z][a-z0-9\-]{4,61}[a-z0-9]/topics/[A-Za-z][A-Za-z0-9\-_.~+%]{2,254}$#', $t) ? $t : '';
}

/** The iOS app's push settings (apns in maillo-config.php), or null while any part is missing. */
function apns_settings($a): ?array
{
    if (!is_array($a)) {
        return null;
    }
    $keyId = strtoupper(trim((string) ($a['keyId'] ?? '')));
    $teamId = strtoupper(trim((string) ($a['teamId'] ?? '')));
    $bundleId = trim((string) ($a['bundleId'] ?? ''));
    if (!preg_match('/^[A-Z0-9]{10}$/', $keyId) || !preg_match('/^[A-Z0-9]{10}$/', $teamId) || !preg_match('/^[A-Za-z0-9.\-]{1,155}$/', $bundleId)) {
        return null;
    }
    return ['keyId' => $keyId, 'teamId' => $teamId, 'bundleId' => $bundleId];
}

/**
 * Loads maillo-config.php: null when there is none, ['__error' => line] when it has a typo.
 * Kept in its own function so the file can't see or change anything here.
 */
function load_php_config(string $root): ?array
{
    $file = $root . '/' . CONFIG_FILE;
    if (!is_file($file)) {
        return null;
    }
    try {
        $data = (static function (string $f) {
            return include $f;
        })($file);
    } catch (Throwable $e) {
        return ['__error' => $e instanceof ParseError ? $e->getLine() : 0];
    }
    return is_array($data) ? $data : ['__error' => 0];
}

function clean_list($v): array
{
    if (!is_array($v)) {
        return [];
    }
    return array_values(array_filter(array_map(function ($s) {
        return strtolower(trim(is_scalar($s) ? (string) $s : ''));
    }, $v)));
}

function read_config(string $root): array
{
    $c = load_php_config($root);
    if ($c === null) {
        fail(500, 'config_missing');
    }
    if (isset($c['__error'])) {
        fail(500, 'config_error');
    }
    $features = is_array($c['features'] ?? null) ? $c['features'] : [];
    return [
        'clientId' => trim((string) ($c['googleClientId'] ?? '')),
        'clientSecret' => trim((string) ($c['googleClientSecret'] ?? '')),
        'geminiKey' => trim((string) ($c['geminiApiKey'] ?? '')),
        'anthropicKey' => trim((string) ($c['anthropicApiKey'] ?? '')),
        'aiProvider' => in_array($p = strtolower(trim((string) ($c['aiProvider'] ?? ''))), ['anthropic', 'gemini'], true) ? $p : '',
        'aiModel' => trim((string) ($c['aiModel'] ?? '')),
        'aiDailyLimit' => max(0, (int) ($c['aiDailyLimit'] ?? 0)),
        'aiEnabled' => !empty($features['ai']),
        'updateCheck' => ($c['updateCheck'] ?? true) !== false,
        'updateChannel' => strtolower(trim((string) ($c['updateChannel'] ?? ''))) === 'beta' ? 'beta' : 'stable',
        'staySignedIn' => !empty($features['staySignedIn']),
        'pushEnabled' => !empty($features['push']),
        'pushTopic' => push_topic((string) ($c['pushTopic'] ?? '')),
        'apns' => apns_settings($c['apns'] ?? null),
        'nativeClientIds' => array_values(array_filter(array_map(function ($id) {
            return is_string($id) && preg_match('/^[0-9A-Za-z\-]+\.apps\.googleusercontent\.com$/', trim($id)) ? trim($id) : '';
        }, is_array($c['nativeClientIds'] ?? null) ? $c['nativeClientIds'] : []))),
        'accounts' => clean_list($c['allowedAccounts'] ?? []),
        // Who may change the install itself (updates, logo, stored secrets): adminAccounts, else the accounts
        // listed one by one in allowedAccounts. Installs that only list domains keep letting everyone in them.
        'admins' => clean_list($c['adminAccounts'] ?? []) ?: clean_list($c['allowedAccounts'] ?? []),
        'domains' => array_map(function ($d) {
            return ltrim($d, '@');
        }, clean_list($c['allowedDomains'] ?? [])),
        'raw' => $c,
    ];
}

/**
 * The key that encrypts refresh tokens at rest, when it's kept apart from them: a MAILLO_SESSION_KEY
 * environment variable (best: outside the web folder) or sessionKey in maillo-config.php. 32 bytes,
 * base64. '' means none is set, and session.php keeps a key in .maillo-oauth.php instead.
 */
function session_key_override(array $cfg): string
{
    foreach ([getenv('MAILLO_SESSION_KEY'), (string) ($cfg['raw']['sessionKey'] ?? '')] as $v) {
        $key = is_string($v) && $v !== '' ? base64_decode(trim($v), true) : false;
        if (is_string($key) && strlen($key) === 32) {
            return $key;
        }
    }
    return '';
}

/** A secret from, in order: maillo-config.php, the host's environment, then what Settings stored. Returns [value, source]. */
function pick_secret(string $fromConfig, string $envName, string $stored): array
{
    if ($fromConfig !== '') {
        return [$fromConfig, 'config'];
    }
    $env = getenv($envName);
    if (is_string($env) && $env !== '') {
        return [$env, 'environment'];
    }
    return [$stored, $stored !== '' ? 'stored' : ''];
}

function http_get(string $url, array $headers = []): array
{
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 15,
            CURLOPT_HTTPHEADER => $headers,
        ]);
        $body = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => [
            'header' => implode("\r\n", $headers),
            'timeout' => 15,
            'ignore_errors' => true,
        ]]);
        $body = @file_get_contents($url, false, $ctx);
        $code = 0;
        if (isset($http_response_header[0]) && preg_match('/\s(\d{3})(\s|$)/', $http_response_header[0], $m)) {
            $code = (int) $m[1];
        }
    }
    return [$code, is_string($body) ? json_decode($body, true) : null];
}

function http_post_json(string $url, array $payload, array $headers = [], int $timeout = 60): array
{
    $body = json_encode($payload, JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE);
    $headers[] = 'Content-Type: application/json';
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => $timeout,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
        ]);
        $res = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => implode("\r\n", $headers),
            'content' => $body,
            'timeout' => $timeout,
            'ignore_errors' => true,
        ]]);
        $res = @file_get_contents($url, false, $ctx);
        $code = 0;
        if (isset($http_response_header[0]) && preg_match('/\s(\d{3})(\s|$)/', $http_response_header[0], $m)) {
            $code = (int) $m[1];
        }
    }
    return [$code, is_string($res) ? json_decode($res, true) : null];
}

function http_post_form(string $url, array $fields): array
{
    $body = http_build_query($fields);
    $headers = ['Content-Type: application/x-www-form-urlencoded'];
    if (function_exists('curl_init')) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 20,
            CURLOPT_POST => true,
            CURLOPT_POSTFIELDS => $body,
            CURLOPT_HTTPHEADER => $headers,
        ]);
        $res = curl_exec($ch);
        $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
        curl_close($ch);
    } else {
        $ctx = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => implode("\r\n", $headers),
            'content' => $body,
            'timeout' => 20,
            'ignore_errors' => true,
        ]]);
        $res = @file_get_contents($url, false, $ctx);
        $code = 0;
        if (isset($http_response_header[0]) && preg_match('/\s(\d{3})(\s|$)/', $http_response_header[0], $m)) {
            $code = (int) $m[1];
        }
    }
    return [$code, is_string($res) ? json_decode($res, true) : null];
}

/** $alsoClients: other OAuth clients of this install whose tokens are accepted too (the iOS app's, for push.php). */
function authorize(array $cfg, array $alsoClients = []): string
{
    $token = (string) ($_POST['token'] ?? '');
    if ($token === '' || !preg_match('/^[A-Za-z0-9._\-~+\/]+=*$/', $token)) {
        fail(401, 'no_token');
    }
    return check_account($cfg, $token, $alsoClients);
}

/** Stops the request unless the account may change the install (see 'admins' in read_config()). */
function require_admin(array $cfg, string $email): void
{
    if ($cfg['admins'] && !in_array(strtolower($email), $cfg['admins'], true)) {
        fail(403, 'not_admin');
    }
}

/**
 * Accounts already checked, by a hash of their token, until the token expires (at most 10 minutes): asking
 * Google twice on every request to Maillo's server made each one slower. Kept in .maillo-auth.php.
 */
function token_cache(string $file, string $key, ?array $put = null): ?array
{
    $fh = @fopen($file, 'c+');
    if (!$fh) {
        return null;
    }
    flock($fh, $put === null ? LOCK_SH : LOCK_EX);
    $raw = (string) stream_get_contents($fh);
    $data = preg_match('/^<\?php \/\/ (\{.*\})$/s', $raw, $m) ? json_decode($m[1], true) : null;
    $data = is_array($data) ? $data : [];
    $now = time();
    $hit = isset($data[$key]) && (int) ($data[$key]['until'] ?? 0) > $now ? $data[$key] : null;
    if ($put !== null) {
        $data = array_filter($data, function ($e) use ($now) {
            return (int) ($e['until'] ?? 0) > $now;
        });
        $data[$key] = $put;
        $data = array_slice($data, -200, null, true);
        ftruncate($fh, 0);
        rewind($fh);
        // A PHP file whose only line is a comment: shows nothing if it's ever requested.
        fwrite($fh, '<?php // ' . json_encode($data, JSON_HEX_TAG | JSON_HEX_QUOT));
        fflush($fh);
    }
    flock($fh, LOCK_UN);
    fclose($fh);
    return $hit;
}

/** Checks that an access token was issued to this install's client, for an allowed account; returns the address. */
function check_account(array $cfg, string $token, array $alsoClients = []): string
{
    if ($cfg['clientId'] === '') {
        fail(403, 'not_configured');
    }
    if (!$cfg['accounts'] && !$cfg['domains']) {
        fail(403, 'no_allowed_accounts');
    }
    $cacheFile = dirname(__FILE__) . '/.maillo-auth.php';
    $key = hash('sha256', $token);
    $known = array_merge([$cfg['clientId']], $alsoClients);
    $hit = token_cache($cacheFile, $key);
    if ($hit && in_array((string) ($hit['aud'] ?? ''), $known, true)) {
        $email = (string) $hit['email'];
    } else {
        $email = verify_token($cfg, $token, $alsoClients, $aud, $ttl);
        token_cache($cacheFile, $key, ['email' => $email, 'aud' => $aud, 'until' => time() + max(0, min(600, $ttl - 30))]);
    }
    // The allowed list is checked every time: it may have changed since the token was cached.
    $domain = substr((string) strrchr($email, '@'), 1);
    if (!in_array($email, $cfg['accounts'], true) && !in_array($domain, $cfg['domains'], true)) {
        fail(403, 'not_allowed');
    }
    return $email;
}

/** Asks Google who a token belongs to; fails the request unless it's this install's (or the iOS app's) client. */
function verify_token(array $cfg, string $token, array $alsoClients, ?string &$audOut, ?int &$ttl): string
{
    [$code, $info] = http_get('https://oauth2.googleapis.com/tokeninfo?access_token=' . rawurlencode($token));
    $aud = is_array($info) ? (string) ($info['aud'] ?? $info['azp'] ?? '') : '';
    $known = hash_equals($cfg['clientId'], $aud);
    foreach ($alsoClients as $id) {
        $known = $known || hash_equals((string) $id, $aud);
    }
    if ($code !== 200 || $aud === '' || !$known) {
        fail(401, 'invalid_token');
    }
    [$code, $profile] = http_get('https://gmail.googleapis.com/gmail/v1/users/me/profile', ['Authorization: Bearer ' . $token]);
    $email = strtolower(is_array($profile) ? (string) ($profile['emailAddress'] ?? '') : '');
    if ($code !== 200 || $email === '') {
        fail(401, 'invalid_token');
    }
    $audOut = $aud;
    $ttl = (int) ($info['expires_in'] ?? 0);
    return $email;
}
