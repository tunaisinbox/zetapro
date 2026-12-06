# トークプロフィールメーカー(Workers 版)

サイト本体と画像生成・リクエスト受付を、**1つの Worker** で配信します。
Cloudflare の「Workers」プロジェクトに GitHub をつなぐ方式で、いまの設定(`npx wrangler deploy`)のまま使えます。

```
zetapro/                  ← GitHub のリポジトリの一番上にこの中身を置く
├─ wrangler.jsonc         … Worker の設定
├─ public/
│   └─ index.html         … サイト本体
├─ src/
│   └─ worker.js          … 画像生成・リクエスト受付(/api/*)
└─ README.md
```

---

## 0. 前に出たエラーの直し方

以前の構成にあった `functions` フォルダと、リポジトリの一番上の `index.html` を**消します**。
(`functions` があると、Cloudflare が Pages 用と判断してデプロイが止まります)

1. GitHub のリポジトリで `functions/api/[[path]].js` を開き、右上の「…」→「Delete file」→ コミット
2. リポジトリの一番上の `index.html` も同じように Delete file
3. 次の手順で、この zip の中身を上げる

## 1. このフォルダの中身を GitHub に上げる

1. リポジトリの「Add file」→「Upload files」
2. `wrangler.jsonc`、`public` フォルダ、`src` フォルダ、`README.md` をドラッグ
   - フォルダの構成が崩れていないか、上げたあとにファイル一覧で確認
3. コミットすると、Cloudflare が自動でビルドを始めます(ビルドコマンドは空、デプロイコマンドは `npx wrangler deploy` のままでOK)
4. `wrangler.jsonc` の `"name"` は、Cloudflare の Worker 名と同じにしてください(違うとビルドが失敗します)

ビルドが成功したら、Worker の URL(`○○.workers.dev`)でサイトが開けます。

## 2. Secrets(合言葉)を入れる

Worker の「Settings」→「Variables and Secrets」→「Add」(種類は **Secret**)

| 名前 | 内容 |
|---|---|
| `ADMIN_TOKEN` | 自分だけが知っている長い合言葉(リクエスト一覧を見るとき用) |
| `TURNSTILE_SECRET` | 5章で作るシークレットキー |

## 3. KV をつなぐ(リクエスト保存と、画像生成の回数制限に必要)

1. ダッシュボードの「Storage & Databases」→「KV」→「Create」で、名前は何でもよいので作る
2. できた KV の **ID** をコピーする
3. GitHub の `wrangler.jsonc` の下のほうにある、`kv_namespaces` の行の `//` を外し、ID を貼る
   - 直前の `}` の後ろにカンマ `,` が必要です(行はすでに `, "kv_namespaces"` で始まっています)
4. コミットして、再デプロイされるのを待つ

KV をつなぐまでは、リクエスト送信と回数制限が働きません(画像生成だけは動きます)。公開前に必ずつないでください。

## 4. Workers AI

`wrangler.jsonc` に `"ai": { "binding": "AI" }` が入っているので、追加の設定は要りません。
無料枠(1日10,000ニューロン)は、画像だと数十枚で尽きることがあります。`DAILY_LIMIT` は最初 30 にしてあるので、様子を見て変えてください(`wrangler.jsonc` の `vars`)。

## 5. ロボット認証(Turnstile)

1. ダッシュボードの「Turnstile」→「Add widget」
2. Hostname にサイトのドメイン(例: `zetapro.○○.workers.dev`)を入れる
3. **サイトキー**を `public/index.html` の先頭にある `TURNSTILE_SITEKEY` に入れる
4. **シークレットキー**を 2章の `TURNSTILE_SECRET` に入れる
5. 独自ドメインをつなぐときは、そのドメインも Hostname に足す

`TURNSTILE_SECRET` を入れないと、認証が行われません。公開前に必ず設定してください。

## 6. 広告(Google AdSense)

1. AdSense に登録してサイトを審査してもらう(プライバシーポリシーのページが必要になることが多いです)
2. 広告ユニットを2つ作る(フォーム下用、ページ下用)
3. `public/index.html` の先頭の `ADSENSE_CLIENT`、`ADSENSE_SLOT_MAIN`、`ADSENSE_SLOT_FOOT` に入れる
4. AdSense に指示された `ads.txt` を `public/` フォルダの中に置く

IDを入れるまでは、広告は表示されません。

## 7. 動作確認

1. サイトで項目をえらび、右側にプロフィールが出ることを確認
2. 「画像をつくる」で「画像を作る」を押して、画像が出ることを確認(最初の1枚は本物で必ず試す)
3. ページ下の「カテゴリーの追加をリクエスト」から1件送る(3章を終えていれば保存される)

## 8. 届いたリクエストを見る

- ダッシュボードの KV の画面で、`req:` から始まるキーを見る
- または次のコマンド(合言葉は `ADMIN_TOKEN`)

```
curl -H "Authorization: Bearer 合言葉" https://サイトのURL/api/requests
```

## うまくいかないとき

| 症状 | 見るところ |
|---|---|
| ビルドが失敗する | `functions` フォルダや、一番上の `index.html` が残っていないか / `wrangler.jsonc` の `name` が Worker 名と同じか |
| サイトが 404 | `public/index.html` の場所と、`wrangler.jsonc` の `assets.directory` |
| 画像が出ない | 無料枠を使い切っていないか(エラーに「無料枠」と出る) |
| 認証が消えない | サイトキーと Hostname が合っているか |
| リクエストが送れない | 3章の KV をつないだか |
