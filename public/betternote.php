<?php
/*
 * "Save to Betternote": relay between Maillo and a Betternote server, so the Betternote token never reaches
 * the browser. Same sign-in check as ai.php: a Google access token for this install's OAuth client, from an
 * account allowed in maillo-config.php.
 *
 * Action (POST, with token):
 *   save   raw (the message as Gmail's format=raw gives it, base64url), link (the conversation in Gmail).
 *          Betternote turns it into a note (POST /api/v1/notes/email): HTML sanitized, files attached,
 *          inline pictures kept. Answers {ok, note: {id, title, url}}.
 *
 * Settings in maillo-config.php: features.betternote, and betternote.url plus a token (betternote.token
 * for everyone allowed here, or betternote.tokens by address). Make the token on Betternote in
 * Settings → API & apps, with "Read and change notes".
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

require __DIR__ . '/maillo-common.php';

const MAX_RAW = 40 * 1048576;   // base64 of Betternote's 30 MB limit

$cfg = read_config(__DIR__);

// The iOS app's web view asks the web install, like ai.php (nativeClientIds).
$fromApp = ($_SERVER['HTTP_ORIGIN'] ?? '') === 'capacitor://localhost' && $cfg['nativeClientIds'];
if ($fromApp) {
    header('Access-Control-Allow-Origin: capacitor://localhost');
    header('Access-Control-Allow-Methods: POST');
    header('Vary: Origin');
    if (($_SERVER['REQUEST_METHOD'] ?? '') === 'OPTIONS') {
        http_response_code(204);
        exit;
    }
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') {
    fail(405, 'method_not_allowed');
}
// A message bigger than the host's post_max_size arrives with nothing in $_POST.
if (!$_POST && (int) ($_SERVER['CONTENT_LENGTH'] ?? 0) > 0) {
    fail(413, 'too_large');
}
if (empty($cfg['raw']['features']['betternote'])) {
    fail(403, 'betternote_disabled');
}
$email = authorize($cfg, $fromApp ? $cfg['nativeClientIds'] : []);

$bn = is_array($cfg['raw']['betternote'] ?? null) ? $cfg['raw']['betternote'] : [];
$url = rtrim(trim((string) ($bn['url'] ?? '')), '/');
$tokens = array_change_key_case(is_array($bn['tokens'] ?? null) ? $bn['tokens'] : [], CASE_LOWER);
$token = trim((string) ($tokens[strtolower($email)] ?? ($bn['token'] ?? '')));
if (!preg_match('#^https://[^\s/]+#i', $url) || $token === '') {
    fail(403, 'betternote_not_configured');
}

$action = (string) ($_POST['action'] ?? '');
if ($action !== 'save') {
    fail(400, 'unknown_action');
}
$raw = (string) ($_POST['raw'] ?? '');
if ($raw === '' || strlen($raw) > MAX_RAW || !preg_match('/^[A-Za-z0-9_\-+\/=\s]+$/', $raw)) {
    fail(strlen($raw) > MAX_RAW ? 413 : 400, strlen($raw) > MAX_RAW ? 'too_large' : 'bad_message');
}
$link = (string) ($_POST['link'] ?? '');
$payload = ['raw' => $raw];
if (preg_match('#^https://mail\.google\.com/\S+$#', $link)) {
    $payload['link'] = $link;
}
$notebook = trim((string) ($bn['notebook'] ?? ''));
if ($notebook !== '') {
    $payload['notebook'] = $notebook;
}
$tags = array_values(array_filter(array_map(function ($t) {
    return is_scalar($t) ? trim((string) $t) : '';
}, is_array($bn['tags'] ?? null) ? $bn['tags'] : [])));
if ($tags) {
    $payload['tags'] = $tags;
}

[$code, $body] = http_post_json($url . '/api/v1/notes/email', $payload, [
    'Authorization: Bearer ' . $token,
    'Accept: application/json',
], 120);

if ($code === 201 && is_array($body['data'] ?? null)) {
    $id = (string) ($body['data']['id'] ?? '');
    out(200, ['ok' => true, 'note' => [
        'id' => $id,
        'title' => (string) ($body['data']['title'] ?? ''),
        'url' => $url . '/notes/' . rawurlencode($id),
    ]]);
}
// Betternote's own message when it gave one (wrong notebook name, too large…); 424 so Cloudflare keeps it.
$detail = is_array($body['error'] ?? null) ? (string) ($body['error']['message'] ?? '') : '';
$error = $code === 0 ? 'unreachable' : ($code === 401 ? 'bad_token' : ($code === 403 ? 'read_only_token' : ($code === 413 ? 'too_large' : 'betternote_error')));
fail(424, $error, $detail !== '' ? ['detail' => substr($detail, 0, 300)] : []);
