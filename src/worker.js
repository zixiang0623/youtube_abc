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
