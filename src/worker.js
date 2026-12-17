// youtube_abc: YouTube API への中継 (Cloudflare Workers)
// - 変数 API_Password: 本人確認用のパスワード(リクエストの x-api-password と照合)
// - 変数 YouTube_API : YouTube Data API v3 のキー(ブラウザには渡さない)
// /api/* 以外は public/ の静的ファイル(ビューアー)を返す

const YT_BASE = 'https://www.googleapis.com/youtube/v3/';
const SEARCH_KEYS = ['part', 'type', 'q', 'maxResults', 'videoEmbeddable', 'regionCode', 'relevanceLanguage', 'pageToken'];
const VIDEO_KEYS = ['part', 'id'];

const jsonHeaders = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: jsonHeaders });
const fail = (status, message, reason) => json({ error: { message, reason, errors: [{ reason }] } }, status);

// 定数時間比較(パスワードの長さや一致位置が漏れないように)
function safeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  const n = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < n; i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

function checkPassword(request, env) {
  const given = request.headers.get('x-api-password') || '';
  if (!given) return false;
  return safeEqual(given, env.API_Password);
}

// 変数 ACCESS が 0 のときはメンテナンス表示にする(未設定・それ以外の値は通常どおり)
const MAINTENANCE_HTML = `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>メンテナンス中</title>
<style>
  :root { color-scheme: light dark; --bg: oklch(0.968 0.006 250); --ink: oklch(0.21 0.02 255); --muted: oklch(0.5 0.02 255); --accent: oklch(0.5 0.21 264); }
  @media (prefers-color-scheme: dark) { :root { --bg: oklch(0.17 0.01 255); --ink: oklch(0.95 0.005 255); --muted: oklch(0.72 0.015 255); --accent: oklch(0.74 0.14 264); } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--ink);
    font-family: "Zen Kaku Gothic New", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", system-ui, sans-serif; text-align: center; }
  main { max-width: 420px; }
  svg { color: var(--accent); margin-bottom: 16px; }
  h1 { margin: 0 0 12px; font-size: 1.5rem; letter-spacing: -.01em; }
  p { margin: 0; color: var(--muted); line-height: 1.8; }
</style>
</head>
<body>
<main>
  <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>
  <h1>メンテナンス中です</h1>
  <p>ただいまサービスを停止しています。再開までしばらくお待ちください。</p>
</main>
<script>
// 1分ごとに状態を確認し、メンテナンスが終わっていたら再読み込みする
setInterval(async () => {
  try {
    const r = await fetch('/api/status', { cache: 'no-store' });
    if (!r.ok) return;
    const j = await r.json();
    if (!j.maintenance) location.reload();
  } catch (e) {}
}, 60000);
</script>
</body>
</html>`;

function isMaintenance(env) {
  return String(env.ACCESS ?? '').trim() === '0';
}

function maintenance(request) {
  const url = new URL(request.url);
  const headers = { 'cache-control': 'no-store', 'retry-after': '3600', 'x-robots-tag': 'noindex' };
  if (url.pathname.startsWith('/api/')) {
    return new Response(JSON.stringify({ error: { message: 'メンテナンス中です', reason: 'maintenance', errors: [{ reason: 'maintenance' }] } }), {
      status: 503, headers: { ...headers, 'content-type': 'application/json; charset=utf-8' }
    });
  }
  return new Response(MAINTENANCE_HTML, { status: 503, headers: { ...headers, 'content-type': 'text/html; charset=utf-8' } });
}

// ---- /ma: メンテナンス切替ページ ----
// 必要な変数: MA(ログイン用パスワード), CF_ACCOUNT_ID, CF_API_TOKEN(Workers Scripts の編集権限)
const MA_PATH = '/ma';
const MA_COOKIE = 'ma_session';
const SCRIPT_NAME = 'youtube-abc';

const htmlHeaders = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
const htmlResponse = (html, status = 200) => new Response(html, { status, headers: htmlHeaders });

function isOpen(env) {
  return String(env.ACCESS ?? '').trim() !== '0';
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getCookie(request, name) {
  const cookies = request.headers.get('cookie') || '';
  const hit = cookies.split(/;\s*/).find((c) => c.startsWith(name + '='));
  return hit ? decodeURIComponent(hit.slice(name.length + 1)) : '';
}

async function maSessionToken(env) {
  return sha256Hex('ma-session:' + env.MA);
}

async function isMaLoggedIn(request, env) {
  const got = getCookie(request, MA_COOKIE);
  return got !== '' && safeEqual(got, await maSessionToken(env));
}

function maLoginPage(error = '') {
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>ログイン</title>
<style>${MA_STYLE}</style></head>
<body><main>
  <h1>メンテナンス切替</h1>
  <form method="post" action="${MA_PATH}/login" class="ma-form">
    <label for="pw">パスワード</label>
    <input id="pw" name="password" type="password" autocomplete="current-password" required autofocus>
    <button type="submit" class="ma-sub">ログイン</button>
    ${error ? `<p class="ma-err">${error}</p>` : ''}
  </form>
</main></body></html>`;
}

function maControlPage(env) {
  const open = isOpen(env);
  const status = open ? '公開中（ACCESS = 1）' : 'メンテナンス中（ACCESS = 0）';
  const label = open ? 'メンテナンスにする' : 'メンテナンスを解除する';
  return `<!doctype html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>メンテナンス切替</title>
<style>${MA_STYLE}</style></head>
<body><main>
  <h1>メンテナンス切替</h1>
  <p class="ma-status">現在: ${status}</p>
  <button id="maToggle" type="button" class="ma-red">${label}</button>
  <p id="maMsg" class="ma-msg" role="status" aria-live="polite"></p>
</main>
<script>
document.getElementById('maToggle').addEventListener('click', async function () {
  var btn = this;
  var msg = document.getElementById('maMsg');
  btn.disabled = true;
  msg.textContent = '切り替えています…';
  try {
    var r = await fetch('${MA_PATH}/toggle', { method: 'POST', cache: 'no-store' });
    var j = await r.json();
    if (!r.ok) throw new Error((j.error && j.error.message) || ('HTTP ' + r.status));
    msg.textContent = '切り替えました。反映まで少しお待ちください。';
    setTimeout(function () { location.reload(); }, 2000);
  } catch (e) {
    msg.textContent = '切り替えに失敗しました: ' + e.message;
    btn.disabled = false;
  }
});
</script>
</body></html>`;
}

const MA_STYLE = `
  :root { color-scheme: light dark; --bg: oklch(0.968 0.006 250); --panel: oklch(1 0 0); --ink: oklch(0.21 0.02 255); --muted: oklch(0.5 0.02 255); --line: oklch(0.91 0.008 250); }
  @media (prefers-color-scheme: dark) { :root { --bg: oklch(0.17 0.01 255); --panel: oklch(0.215 0.012 255); --ink: oklch(0.95 0.005 255); --muted: oklch(0.72 0.015 255); --line: oklch(0.3 0.012 255); } }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; padding: 24px; background: var(--bg); color: var(--ink);
    font-family: "Zen Kaku Gothic New", "Hiragino Sans", "Yu Gothic UI", "Noto Sans JP", system-ui, sans-serif; }
  main { width: min(360px, 100%); text-align: center; }
  h1 { margin: 0 0 16px; font-size: 1.3rem; }
  .ma-status { color: var(--muted); margin: 0 0 24px; }
  .ma-red { position: relative; width: 200px; height: 200px; margin: 8px auto 0; padding: 0 22px; border: 0; border-radius: 50%; cursor: pointer;
    color: #fff; font: inherit; font-size: 1.05rem; font-weight: 700; line-height: 1.35; text-shadow: 0 1px 2px rgb(0 0 0 / .45);
    background: radial-gradient(circle at 36% 30%, oklch(0.74 0.19 27) 0%, oklch(0.56 0.23 27) 46%, oklch(0.4 0.2 27) 100%);
    box-shadow:
      0 0 0 9px oklch(0.2 0.015 255),
      0 0 0 11px oklch(0.4 0.015 255),
      0 0 0 13px oklch(0.14 0.01 255),
      inset 0 -12px 20px oklch(0.3 0.16 27 / .65),
      inset 0 8px 14px oklch(1 0 0 / .32),
      0 22px 28px -10px oklch(0.3 0.2 27 / .7);
    transition: transform .08s ease, box-shadow .08s ease, filter .15s ease; }
  .ma-red::before { content: ""; position: absolute; left: 14%; right: 14%; top: 7%; height: 40%; border-radius: 50%; pointer-events: none;
    background: linear-gradient(oklch(1 0 0 / .5), oklch(1 0 0 / 0)); }
  .ma-red:hover:not(:disabled) { filter: brightness(1.06); }
  .ma-red:active:not(:disabled) { transform: translateY(7px) scale(.985);
    box-shadow:
      0 0 0 9px oklch(0.2 0.015 255),
      0 0 0 11px oklch(0.4 0.015 255),
      0 0 0 13px oklch(0.14 0.01 255),
      inset 0 6px 12px oklch(0.25 0.15 27 / .7),
      0 6px 10px -6px oklch(0.3 0.2 27 / .6); }
  .ma-red:focus-visible { outline: 3px solid var(--accent, oklch(0.6 0.2 264)); outline-offset: 18px; }
  .ma-red:disabled { filter: saturate(.45) brightness(.9); cursor: wait; }
  .ma-msg { min-height: 1.6em; color: var(--muted); font-size: .9rem; margin: 16px 0 0; }
  .ma-form { display: grid; gap: 10px; text-align: left; }
  .ma-form label { font-size: .9rem; color: var(--muted); }
  .ma-form input { height: 44px; padding: 0 12px; border-radius: 10px; border: 1px solid var(--line); background: var(--panel); color: var(--ink); font: inherit; }
  .ma-sub { height: 44px; border: 0; border-radius: 10px; background: var(--ink); color: var(--bg); font: inherit; cursor: pointer; }
  .ma-err { color: oklch(0.55 0.2 27); margin: 0; font-size: .9rem; }
`;

// Cloudflare API でこの Worker の ACCESS(通常の変数)だけを書き換える
// 既存の bindings を取り直し、ACCESS だけ差し替える。Secret は keep_bindings で残す
async function cfApi(env, path, init = {}) {
  const headers = { authorization: 'Bearer ' + env.CF_API_TOKEN };
  // JSON で送るときだけ Content-Type を付ける(FormData の場合は fetch が境界付きで自動設定する)
  if (typeof init.body === 'string') headers['content-type'] = 'application/json';
  const r = await fetch('https://api.cloudflare.com/client/v4' + path, { ...init, headers });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) {
    throw new Error((j.errors && j.errors[0] && j.errors[0].message) || ('Cloudflare API HTTP ' + r.status));
  }
  return j.result;
}

async function setAccessVar(env, value) {
  const base = `/accounts/${env.CF_ACCOUNT_ID}/workers/scripts/${SCRIPT_NAME}/settings`;
  const current = await cfApi(env, base);
  // bindings が取れなければ中止する(取れていない状態で書くと、ASSETS などが消えるため)
  if (!current || !Array.isArray(current.bindings)) {
    throw new Error('現在の設定を取得できなかったため、変更を中止しました');
  }
  const bindings = current.bindings.filter(
    (b) => b.type !== 'secret_text' && !(b.type === 'plain_text' && b.name === 'ACCESS')
  );
  bindings.push({ type: 'plain_text', name: 'ACCESS', text: value });
  // 設定の変更は multipart/form-data で、"settings" というパートに JSON を入れて送る
  const form = new FormData();
  form.append('settings', new Blob([JSON.stringify({ bindings, keep_bindings: ['secret_text'] })], { type: 'application/json' }));
  await cfApi(env, base, { method: 'PATCH', body: form });
}

async function handleMa(request, env, url) {
  if (!env.MA) return htmlResponse('<p>変数 MA が設定されていません。</p>', 500);

  if (url.pathname === MA_PATH && request.method === 'GET') {
    return htmlResponse((await isMaLoggedIn(request, env)) ? maControlPage(env) : maLoginPage());
  }
  if (url.pathname === MA_PATH + '/login' && request.method === 'POST') {
    const form = await request.formData();
    const pw = String(form.get('password') || '');
    if (!safeEqual(pw, env.MA)) return htmlResponse(maLoginPage('パスワードが違います'), 401);
    const token = await maSessionToken(env);
    return new Response(null, {
      status: 303,
      headers: {
        location: MA_PATH,
        'set-cookie': `${MA_COOKIE}=${token}; Path=${MA_PATH}; HttpOnly; Secure; SameSite=Strict; Max-Age=86400`,
        'cache-control': 'no-store'
      }
    });
  }
  if (url.pathname === MA_PATH + '/toggle' && request.method === 'POST') {
    if (!(await isMaLoggedIn(request, env))) return fail(401, 'ログインが必要です', 'unauthorized');
    const next = isOpen(env) ? '0' : '1';
    try {
      await setAccessVar(env, next);
    } catch (e) {
      return fail(502, e.message, 'cloudflareApi');
    }
    return json({ ok: true, access: next });
  }
  return htmlResponse('<p>見つかりません</p>', 404);
}

function pick(url, keys) {
  const p = new URLSearchParams();
  for (const k of keys) {
    const v = url.searchParams.get(k);
    if (v) p.set(k, v);
  }
  return p;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === MA_PATH || url.pathname.startsWith(MA_PATH + '/')) return handleMa(request, env, url);
    // 状態確認用(メンテナンス中でも応答する)
    if (url.pathname === '/api/status') return json({ maintenance: isMaintenance(env) });
    if (isMaintenance(env)) return maintenance(request);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);

    if (!env.YouTube_API || !env.API_Password) {
      return fail(500, 'サーバーの設定が不足しています(YouTube_API / API_Password)', 'misconfigured');
    }
    if (request.method !== 'GET') return fail(405, 'GET のみ対応しています', 'methodNotAllowed');
    if (!checkPassword(request, env)) return fail(401, 'パスワードが違います', 'unauthorized');

    if (url.pathname === '/api/auth') return json({ ok: true });

    let path;
    let keys;
    if (url.pathname === '/api/yt/search') { path = 'search'; keys = SEARCH_KEYS; }
    else if (url.pathname === '/api/yt/videos') { path = 'videos'; keys = VIDEO_KEYS; }
    else return fail(404, '見つかりません', 'notFound');

    const params = pick(url, keys);
    params.set('key', env.YouTube_API);
    const r = await fetch(YT_BASE + path + '?' + params.toString());
    return new Response(r.body, { status: r.status, headers: jsonHeaders });
  }
};
