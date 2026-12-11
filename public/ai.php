<?php
/*
 * Relay between Maillo and an AI service (Claude through the Anthropic API, or Gemini), so the
 * API key never reaches the browser.
 * Same sign-in check as update.php: a Google access token for this install's OAuth
 * client, from an account allowed in maillo-config.php.
 *
 * Actions (POST, with token):
 *   status       whether a key is stored, the service and model, and today's usage
 *   set_key      store a Claude or Gemini API key (key); which one it is comes from its prefix
 *   remove_key   delete the stored key
 *   generate     run instructions on input text (instructions, input, enc=b64 when both are base64,
 *                json=1 for JSON output, temperature 0–1)
 *
 * The key comes from maillo-config.php (anthropicApiKey, then geminiApiKey) if it's set there, else
 * an ANTHROPIC_API_KEY or GEMINI_API_KEY environment variable, else the one saved from Settings in
 * .maillo-ai.php (.mailmax-ai.php before the rename), which the updater never replaces, backs up or
 * serves. aiProvider in maillo-config.php ('anthropic' or 'gemini') limits it to one service.
 */
declare(strict_types=1);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

require __DIR__ . '/maillo-common.php';

const DEFAULT_MODELS = ['anthropic' => 'claude-haiku-5-5', 'gemini' => 'gemini-flash-latest'];
const ANTHROPIC_API = 'https://api.anthropic.com/v1/';
const ANTHROPIC_VERSION = '2023-06-01';
const ANTHROPIC_MAX_TOKENS = 8192;
const DEFAULT_DAILY_LIMIT = 300;
const MAX_INSTRUCTIONS = 8000;
const MAX_INPUT = 300000;

$root = __DIR__;
$secretFile = $root . '/.maillo-ai.php';
$legacySecretFile = $root . '/.mailmax-ai.php';
$usageFile = $root . '/.maillo-ai-usage.json';

// Files saved before the rename to Maillo move to their new names. If the move fails,
// the old key file is still used.
foreach ([[$legacySecretFile, $secretFile], [$root . '/.mailmax-ai-usage.json', $usageFile]] as [$old, $new]) {
    if (!is_file($new) && is_file($old)) {
        @rename($old, $new);
    }
}
if (!is_file($secretFile) && is_file($legacySecretFile)) {
    $secretFile = $legacySecretFile;
}

$cfg = read_config($root);

// The iOS app's web view (its origin is capacitor://localhost) may ask for text, once its OAuth client is
// listed in nativeClientIds. Managing the key stays in the web install's Settings.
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

if (!$cfg['aiEnabled']) {
    fail(403, 'ai_disabled');
}
$email = authorize($cfg, $fromApp ? $cfg['nativeClientIds'] : []);
$limit = $cfg['aiDailyLimit'] > 0 ? $cfg['aiDailyLimit'] : DEFAULT_DAILY_LIMIT;

/** Which service a key belongs to: Anthropic keys start with sk-ant-. */
function key_provider(string $key): string
{
    return strncmp($key, 'sk-ant-', 7) === 0 ? 'anthropic' : 'gemini';
}

/**
 * The key, where it came from (config, environment or stored) and its service. maillo-config.php wins,
 * then the environment, then Settings; within each, Claude before Gemini. aiProvider keeps only one.
 */
function key_info(array $cfg, string $file): array
{
    $data = is_file($file) ? include $file : null;
    $stored = is_array($data) ? (string) ($data['key'] ?? '') : '';
    $only = $cfg['aiProvider'];
    $candidates = [
        [$cfg['anthropicKey'], 'config', 'anthropic'],
        [$cfg['geminiKey'], 'config', 'gemini'],
        [(string) getenv('ANTHROPIC_API_KEY'), 'environment', 'anthropic'],
        [(string) getenv('GEMINI_API_KEY'), 'environment', 'gemini'],
        [$stored, 'stored', $stored !== '' ? key_provider($stored) : ''],
    ];
    foreach ($candidates as [$key, $source, $provider]) {
        if ($key !== '' && ($only === '' || $only === $provider)) {
            return [$key, $source, $provider];
        }
    }
    return ['', '', $only !== '' ? $only : 'anthropic'];
}

/** The model to use with a service: aiModel when it's one of that service's, else the default. */
function model_for(array $cfg, string $provider): string
{
    $m = $cfg['aiModel'];
    if (preg_match('/^[a-z0-9.\-]{1,64}$/', $m) && (strncmp($m, 'claude-', 7) === 0) === ($provider === 'anthropic')) {
        return $m;
    }
    return DEFAULT_MODELS[$provider];
}

function stored_key(array $cfg, string $file): string
{
    return key_info($cfg, $file)[0];
}

function anthropic_headers(string $key): array
{
    return ['x-api-key: ' . $key, 'anthropic-version: ' . ANTHROPIC_VERSION];
}

function short(string $text): string
{
    return function_exists('mb_substr') ? mb_substr($text, 0, 240) : substr($text, 0, 240);
}

function usage_today(string $file, string $email): int
{
    $data = is_file($file) ? json_decode((string) @file_get_contents($file), true) : null;
    if (!is_array($data) || ($data['date'] ?? '') !== gmdate('Y-m-d')) {
        return 0;
    }
    return (int) ($data['counts'][$email] ?? 0);
}

function count_use(string $file, string $email): void
{
    $fh = @fopen($file, 'c+');
    if (!$fh) {
        return;
    }
    flock($fh, LOCK_EX);
    $data = json_decode((string) stream_get_contents($fh), true);
    if (!is_array($data) || ($data['date'] ?? '') !== gmdate('Y-m-d')) {
        $data = ['date' => gmdate('Y-m-d'), 'counts' => []];
    }
    $data['counts'][$email] = (int) ($data['counts'][$email] ?? 0) + 1;
    ftruncate($fh, 0);
    rewind($fh);
    fwrite($fh, json_encode($data));
    flock($fh, LOCK_UN);
    fclose($fh);
}

$action = (string) ($_POST['action'] ?? '');

if ($action === 'status') {
    [$key, $source, $provider] = key_info($cfg, $secretFile);
    out(200, [
        'ok' => true,
        'configured' => $key !== '',
        'source' => $key !== '' ? $source : null,
        'provider' => $provider,
        'model' => model_for($cfg, $provider),
        'used' => usage_today($usageFile, $email),
        'limit' => $limit,
        'writable' => is_writable($root),
    ]);
}

if (($action === 'set_key' || $action === 'remove_key') && in_array(key_info($cfg, $secretFile)[1], ['config', 'environment'], true)) {
    // Set in maillo-config.php or by the host: change it there.
    fail(409, 'key_fixed');
}

if ($action === 'set_key' || $action === 'remove_key') {
    if ($fromApp) {
        fail(403, 'not_from_app');
    }
    require_admin($cfg, $email);
}

if ($action === 'set_key') {
    $key = trim((string) ($_POST['key'] ?? ''));
    if (!preg_match('/^[A-Za-z0-9_\-]{20,200}$/', $key)) {
        fail(400, 'invalid_key');
    }
    $provider = key_provider($key);
    if ($cfg['aiProvider'] !== '' && $cfg['aiProvider'] !== $provider) {
        fail(400, 'wrong_provider', ['provider' => $cfg['aiProvider']]);
    }
    $model = model_for($cfg, $provider);
    if ($provider === 'anthropic') {
        [$code] = http_get(ANTHROPIC_API . 'models/' . rawurlencode($model), anthropic_headers($key));
    } else {
        [$code] = http_get('https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($model), ['x-goog-api-key: ' . $key]);
    }
    if ($code === 400 || $code === 401 || $code === 403) {
        fail(400, $provider === 'anthropic' ? 'anthropic_key_rejected' : 'key_rejected');
    }
    if ($code === 404) {
        fail(400, 'model_not_found', ['model' => $model]);
    }
    if ($code !== 200) {
        fail(424, $provider . '_unreachable');
    }
    $php = "<?php\n// API key for Maillo's AI relay. Do not share this file.\nreturn " . var_export(['key' => $key, 'provider' => $provider, 'saved' => gmdate('c'), 'by' => $email], true) . ";\n";
    if (@file_put_contents($secretFile, $php, LOCK_EX) === false) {
        fail(500, 'not_writable');
    }
    @chmod($secretFile, 0600);
    out(200, ['ok' => true, 'configured' => true, 'source' => 'stored', 'provider' => $provider, 'model' => $model]);
}

if ($action === 'remove_key') {
    if (is_file($secretFile) && !@unlink($secretFile)) {
        fail(500, 'not_writable');
    }
    out(200, ['ok' => true, 'configured' => stored_key($cfg, $secretFile) !== '']);
}

if ($action === 'generate') {
    [$key, , $provider] = key_info($cfg, $secretFile);
    if ($key === '') {
        fail(409, 'no_key');
    }
    $model = model_for($cfg, $provider);
    $instructions = (string) ($_POST['instructions'] ?? '');
    $input = (string) ($_POST['input'] ?? '');
    // Maillo sends both base64-encoded: email text and prompts often trip hosts' firewalls
    // (ModSecurity rules), which then answer with an error page instead of reaching this file.
    if (($_POST['enc'] ?? '') === 'b64') {
        $instructions = base64_decode($instructions, true);
        $input = base64_decode($input, true);
        if ($instructions === false || $input === false) {
            fail(400, 'bad_input');
        }
    }
    if ($input === '' || strlen($input) > MAX_INPUT || strlen($instructions) > MAX_INSTRUCTIONS) {
        fail(400, 'bad_input');
    }
    if (usage_today($usageFile, $email) >= $limit) {
        fail(429, 'daily_limit', ['limit' => $limit]);
    }
    // Each task picks its own: 0 for proofreading, higher for drafts.
    $temperature = is_numeric($_POST['temperature'] ?? null) ? max(0.0, min(1.0, (float) $_POST['temperature'])) : 0.3;
    $json = ($_POST['json'] ?? '') === '1';
    count_use($usageFile, $email);
    @set_time_limit(120);
    $result = $provider === 'anthropic'
        ? ask_anthropic($key, $model, $instructions, $input, $temperature, $json)
        : ask_gemini($key, $model, $instructions, $input, $temperature, $json);
    out(200, ['ok' => true] + $result);
}

/** Claude through the Anthropic Messages API. Returns text, model and usage, or fails with anthropic_* codes. */
function ask_anthropic(string $key, string $model, string $instructions, string $input, float $temperature, bool $json): array
{
    if ($json) {
        // No JSON switch like Gemini's: ask for it, then take off any code fence.
        $instructions = trim($instructions . "\n\nAnswer with the JSON only: no code fence, nothing before or after it.");
    }
    $payload = [
        'model' => $model,
        'max_tokens' => ANTHROPIC_MAX_TOKENS,
        'messages' => [['role' => 'user', 'content' => $input]],
        'temperature' => $temperature,
    ];
    if ($instructions !== '') {
        $payload['system'] = $instructions;
    }
    $url = ANTHROPIC_API . 'messages';
    [$code, $res] = http_post_json($url, $payload, anthropic_headers($key), 90);
    $why = is_array($res) ? (string) ($res['error']['message'] ?? '') : '';
    // A model that doesn't take a temperature refuses it: ask once more without.
    if ($code === 400 && stripos($why, 'temperature') !== false) {
        unset($payload['temperature']);
        [$code, $res] = http_post_json($url, $payload, anthropic_headers($key), 90);
        $why = is_array($res) ? (string) ($res['error']['message'] ?? '') : '';
    }
    if ($code === 429) {
        fail(429, 'anthropic_quota');
    }
    if ($code === 529 || $code === 503) {
        fail(424, 'anthropic_busy');
    }
    if ($code === 402 || ($code === 400 && stripos($why, 'credit balance') !== false)) {
        fail(402, 'anthropic_billing');
    }
    if ($code === 400 || $code === 401 || $code === 403 || $code === 404 || $code === 413) {
        fail(424, 'anthropic_rejected', ['detail' => short($why)]);
    }
    if ($code === 0) {
        fail(424, 'anthropic_timeout');
    }
    if ($code !== 200 || !is_array($res)) {
        fail(424, 'anthropic_unreachable', ['detail' => 'HTTP ' . $code]);
    }
    $text = '';
    foreach ((array) ($res['content'] ?? []) as $block) {
        if (($block['type'] ?? '') === 'text') {
            $text .= (string) ($block['text'] ?? '');
        }
    }
    if ($json) {
        $text = preg_replace('/^\s*```(?:json)?\s*|\s*```\s*$/', '', $text);
    }
    if (trim($text) === '') {
        fail(424, 'empty_response', ['reason' => (string) ($res['stop_reason'] ?? '')]);
    }
    return [
        'text' => $text,
        'model' => (string) ($res['model'] ?? $model),
        'usage' => [
            'input' => (int) ($res['usage']['input_tokens'] ?? 0),
            'output' => (int) ($res['usage']['output_tokens'] ?? 0),
        ],
    ];
}

/** Gemini through the Generative Language API. Returns text, model and usage, or fails with gemini_* codes. */
function ask_gemini(string $key, string $model, string $instructions, string $input, float $temperature, bool $json): array
{
    $payload = [
        'contents' => [['role' => 'user', 'parts' => [['text' => $input]]]],
        'generationConfig' => ['temperature' => $temperature],
    ];
    if ($instructions !== '') {
        $payload['systemInstruction'] = ['parts' => [['text' => $instructions]]];
    }
    if ($json) {
        $payload['generationConfig']['responseMimeType'] = 'application/json';
    }
    $url = 'https://generativelanguage.googleapis.com/v1beta/models/' . rawurlencode($model) . ':generateContent';
    // Low thinking keeps answers quick enough for shared hosts' request time limits. Models that
    // don't take a thinking level (older ones) refuse it, so ask once more without it.
    $fast = $payload;
    $fast['generationConfig']['thinkingConfig'] = ['thinkingLevel' => 'low'];
    [$code, $res] = http_post_json($url, $fast, ['x-goog-api-key: ' . $key]);
    if ($code === 400 && stripos(is_array($res) ? (string) ($res['error']['message'] ?? '') : '', 'think') !== false) {
        [$code, $res] = http_post_json($url, $payload, ['x-goog-api-key: ' . $key]);
    }
    if ($code === 429) {
        fail(429, 'gemini_quota');
    }
    if ($code === 402) {
        fail(402, 'gemini_billing');
    }
    if ($code === 400 || $code === 401 || $code === 403 || $code === 404) {
        $why = is_array($res) ? (string) ($res['error']['message'] ?? $res['error']['status'] ?? '') : '';
        fail(424, 'gemini_rejected', ['detail' => short($why)]);
    }
    if ($code === 0) {
        fail(424, 'gemini_timeout');
    }
    if ($code !== 200 || !is_array($res)) {
        fail(424, 'gemini_unreachable', ['detail' => 'HTTP ' . $code]);
    }
    $cand = $res['candidates'][0] ?? null;
    $text = '';
    foreach ((array) ($cand['content']['parts'] ?? []) as $part) {
        if (empty($part['thought'])) {
            $text .= (string) ($part['text'] ?? '');
        }
    }
    if ($text === '') {
        fail(424, 'empty_response', ['reason' => (string) ($cand['finishReason'] ?? $res['promptFeedback']['blockReason'] ?? '')]);
    }
    return [
        'text' => $text,
        'model' => (string) ($res['modelVersion'] ?? $model),
        'usage' => [
            'input' => (int) ($res['usageMetadata']['promptTokenCount'] ?? 0),
            'output' => (int) ($res['usageMetadata']['candidatesTokenCount'] ?? 0),
        ],
    ];
}

fail(400, 'unknown_action');
