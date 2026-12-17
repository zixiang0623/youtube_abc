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
<title>メンテナンス中 | YouTubeサーチブログ</title>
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
