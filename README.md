# youtube_abc

YouTube 動画をキーワードで検索し、埋め込みプレーヤーで再生するページです。

- 画面: `public/index.html`(1 枚で完結)
- 中継: `src/worker.js`(`/api/*` を受け、YouTube Data API へ中継)
- 配信: Cloudflare Workers(`wrangler.jsonc`)

## メンテナンス切替ページ(/ma)

`/ma` を開くと、パスワード入力画面が出ます。ログインすると、赤いボタンが1つだけ表示されます。押すと `ACCESS` が `0`（メンテナンス）と `1`（公開）で切り替わります。メンテナンス中も `/ma` は使えます。

追加で設定する変数:

| 名前 | 種類 | 役割 |
| --- | --- | --- |
| `MA` | Secret | `/ma` にログインするためのパスワード |
| `CF_ACCOUNT_ID` | Variable | Cloudflare のアカウント ID |
| `CF_API_TOKEN` | Secret | Workers Scripts の編集権限を持つ API トークン（この Worker の設定だけに使う） |

切り替えは Cloudflare API で `ACCESS` を書き換えます。反映まで少し時間がかかることがあります。

## 視聴履歴(KV)

動画を再生すると、ID・タイトル・チャンネル名・日時を KV に保存します（保存期間 90 日）。閲覧は `/ma/history`（ログイン後）で行えます。

セットアップ:
設定済み: KV の名前空間 `youtube-abc-history`（ID `517b0e1967f042d99d80bd44e11a096c`）を `wrangler.jsonc` の `kv_namespaces` にバインドしています（バインド名 `HISTORY`）。

別の KV に変えるときは、`wrangler.jsonc` の `id` を書き換えてください。

## 広告(AdSense)

プレーヤーの直下に広告枠があります。`public/index.html` の次の 2 つを入れると表示されます（空のあいだは何も出ません）。

- `AD_CLIENT`: パブリッシャー ID（`ca-pub-...`）
- `AD_SLOT`: 広告ユニットの ID

AdSense の審査に通っている必要があります。広告の配信には Cookie を使うため、規約（第4条）で説明しています。EU などでは、広告用 Cookie に事前の同意が必要になる場合があります。その対応は別途必要です。

切り替え画面の見た目は `public/ma.html` にあります。Worker はこのファイルを読み、現在の状態（公開中/メンテナンス中）とボタンの文言を差し込んで返します。

## 利用規約

規約は `public/terms.md` の 1 ファイル（Markdown）にまとめています。初回アクセス時に同意しないと、検索や再生はできません。同意の記録は `yt.terms` としてブラウザに保存されます。規約を改定したときは、`public/index.html` の `TERMS_VERSION` の番号を上げると、次回から再度同意が求められます。

## 構成と仕組み

キーワード検索は、ブラウザから直接 YouTube へ行かず、Worker を経由します。

1. 画面右上の鍵ボタンからアクセスパスワードを入力(このブラウザにだけ保存)
2. 検索のたびに、パスワードを `x-api-password` ヘッダーで Worker へ送る
3. Worker がパスワードを `API_Password` と照合し、一致したときだけ `YouTube_API` を使って YouTube に問い合わせる

YouTube の API キーはブラウザに届きません。URL を貼り付けての再生はパスワード不要です。

## Cloudflare の変数

| 名前 | 役割 |
| --- | --- |
| `ACCESS` | `0` にするとサイト全体がメンテナンス表示になり、API も停止します。それ以外(未設定を含む)は通常どおり使えます。開いているページも1分ごとに状態を確認し、切り替わると自動で再読み込みします |

## Cloudflare の変数(必須)

Workers & Pages → このプロジェクト → Settings → Variables and Secrets に、次の 2 つを追加してください(Secret 推奨)。

| 名前 | 役割 |
| --- | --- |
| `YouTube_API` | YouTube Data API v3 のキー |
| `API_Password` | 本人確認用のパスワード |

名前は大文字小文字も含めて一致させてください。

`wrangler.jsonc` の `keep_vars: true` は、デプロイのたびにダッシュボードで設定した変数（`ACCESS` など）が消えないようにするための設定です。この設定を消さないでください。

## ローカルで動かす

`.dev.vars`(git には入りません)に次を書いて `npx wrangler dev` を実行します。

```
YouTube_API=ここにYouTubeのAPIキー
API_Password=ここに任意のパスワード
```

## デプロイ

```bash
npm install
npx wrangler deploy
```

`file://` で直接開くと YouTube の埋め込みがエラー 153 になることがあるため、必ず http(s) 経由で開いてください。
