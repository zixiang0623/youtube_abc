# youtube_abc

YouTube 動画をキーワードで検索し、埋め込みプレーヤーで再生する単一 HTML ページです。

- ビューアー本体: `public/index.html`(1 枚で完結)
- 配信: Cloudflare Workers の静的アセット(`wrangler.jsonc` の `assets.directory` が `./public`)
- キーワード検索には YouTube Data API v3 のキーが必要です(画面右上の鍵ボタンから設定。キーはブラウザ内にだけ保存されます)
- YouTube の URL を貼り付けると、キーなしでそのまま再生できます

## ローカルで動かす

```bash
npm install
npx wrangler dev
```

## デプロイ

```bash
npx wrangler deploy
```

`http://localhost` などの単純な `file://` での表示は YouTube 側でエラー 153 になることがあるため、必ず http(s) 経由で開いてください。
