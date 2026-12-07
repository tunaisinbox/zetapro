# トークプロフィールメーカー(Workers 版)

サイト本体・画像生成・リクエスト受付・管理ページを、**1つの Worker** で配信します。
GitHub → Cloudflare Workers(`npx wrangler deploy`)の、いまの設定のまま使えます。

```
zetapro/                    ← GitHub のリポジトリの一番上にこの中身を置く
├─ wrangler.jsonc           … Worker の設定(地域・認証・上限など)
├─ public/
│   ├─ index.html           … サイト本体
│   └─ admin.html           … リクエストを見る管理ページ(/admin)
├─ src/
│   ├─ worker.js            … 地域の確認・認証・API
│   └─ gate.js              … 最初のロボット認証画面
└─ README.md
```

## アクセスの流れ

すべてのアクセスは、次の順に確認されます。

1. **日本国内からか?** 国外 / Tor / VPN・サーバー系のネットワークなら、案内ページ(`https://syosai.nekobox.jp/gaikoku`)へ移動
2. **ロボット認証を通ったか?** まだなら、最初の画面で Turnstile の認証だけを表示(通るまでサイト本体は返しません)
3. 通れば、サイト本体を表示(認証は12時間有効)

---

## 1. GitHub に上げる

前回の分は上書きで構いません。**新しく増えたのは `public/admin.html` と `src/gate.js` です。**

1. リポジトリの「Add file」→「Upload files」で、`wrangler.jsonc`、`public`、`src`、`README.md` をドラッグ
2. コミット → 自動でデプロイされる
3. `wrangler.jsonc` の `"name"` が、Cloudflare 上の Worker 名と同じか確認

## 2. Turnstile(最初の認証画面)

1. ダッシュボードの「Turnstile」→「Add widget」
   - Hostname: サイトのドメイン(例: `zetapro.○○.workers.dev`)
   - Widget Mode: `Managed`
2. **サイトキー**を `wrangler.jsonc` の `"TURNSTILE_SITEKEY": ""` に入れる(公開してよい値です)
3. **シークレットキー**を、Worker の「Settings」→「Variables and Secrets」に **Secret** で `TURNSTILE_SECRET` として入れる

`TURNSTILE_SECRET` を入れると、最初の認証画面が有効になります。入れないうちは認証なしで表示されます(準備中のみ)。公開前に必ず入れてください。

## 3. Secrets(合言葉)

Worker の「Settings」→「Variables and Secrets」→「Add」(種類は **Secret**)

| 名前 | 内容 |
|---|---|
| `TURNSTILE_SECRET` | 2章のシークレットキー |
| `ADMIN_TOKEN` | 管理ページを開くための合言葉(長めに) |
| `SESSION_SECRET` | 認証Cookieの署名に使う、長いランダムな文字列(省略すると `TURNSTILE_SECRET` を使います) |

## 4. KV をつなぐ(リクエスト保存・回数制限に必要)

1. ダッシュボードの「Storage & Databases」→「KV」→「Create」で作る
2. できた KV の **ID** をコピー
3. `wrangler.jsonc` の下のほうの `kv_namespaces` の行の `//` を外して、ID を貼る
4. コミットして、再デプロイを待つ

KV がないと、リクエストの保存と、画像生成の回数制限が働きません。公開前に必ずつないでください。

## 5. リクエストを見るページ

`https://サイトのURL/admin` を開き、`ADMIN_TOKEN` の合言葉を入れます。

- 新しい順に一覧表示 / 「削除」で1件ずつ消せる / 「ぜんぶコピー」でまとめてコピー
- 合言葉を10回まちがえると、1時間ロックされます
- このページも、日本国内からの認証済みのアクセスしか開けません

## 6. 国外・VPN の制限

`wrangler.jsonc` の `vars` で設定します。

| 名前 | 意味 |
|---|---|
| `ALLOWED_COUNTRIES` | 許可する国コード。`"JP"` のみ。複数は `"JP,US"` のようにカンマ区切り |
| `FOREIGN_URL` | 国外のときの移動先(案内ページ)。別に配布している `gaikoku-page` を公開 |
| `BLOCK_ORG_REGEX` | 日本国内でも止めたいネットワークの会社名(の一部)。`\|` で区切る |

**できること / できないこと**
- IP アドレスの国で判定するので、**国外のサーバーから出てくる VPN や、Tor は止まります。**
- **日本のサーバーから出てくる VPN は、見た目が日本のアクセスと同じなので、完全には止められません。** `BLOCK_ORG_REGEX` で、よくあるVPN・サーバー系の会社名(M247、Mullvad、Amazon など)を止めていますが、あくまで簡易的なものです。
- 逆に、日本の利用者でも、VPN アプリを使っていたり、iCloud プライベートリレーを使っていたりすると、止まることがあります。

## 7. 先に知っておくこと

- **Google AdSense の審査・検索エンジンの巡回は、国外のサーバーから来ます。** そのため、国外ブロックと認証画面の両方で止まり、審査に通らなかったり、検索に出なくなったりします。広告を使うなら、この点を先に確認してください。
- 旅行中など、国外からは自分も開けません(Cloudflare のダッシュボードは別なので、設定の変更はできます)。
- 手元の確認用に、`SKIP_GEO` を `"1"` にすると地域の確認をやめられます。**公開前に必ず消してください。**
- Cloudflare 無料プランの Worker は、1日 100,000 リクエストまでです。いまの構成は、ページを開くたびに Worker を通ります。

## 8. 広告(Google AdSense)

`public/index.html` の先頭の `ADSENSE_CLIENT`、`ADSENSE_SLOT_MAIN`、`ADSENSE_SLOT_FOOT` に入れます。
入れるまでは、広告は表示されません(7章の注意を確認してください)。

## 9. 動作確認

1. サイトを開く → 最初に認証の画面が出る → 通るとサイトが開く
2. 項目をえらび、プロフィールが出る / 画像生成で画像が出る(最初の1枚は本物で必ず試す)
3. ページ下の「カテゴリーの追加をリクエスト」から1件送る → `/admin` に出る
4. スマホの回線(Wi-Fi をオフ)でも開けるか確認

## うまくいかないとき

| 症状 | 見るところ |
|---|---|
| 自分(日本)なのに案内ページに飛ばされる | VPN・プライベートリレーをオフにする / `BLOCK_ORG_REGEX` に自分の回線の会社名が入っていないか |
| 認証の画面で止まる | `TURNSTILE_SITEKEY` と Hostname が合っているか / Cookie が有効か |
| `/admin` で「KV がつながっていません」 | 4章 |
| 画像が出ない | 無料枠を使い切っていないか(今日の上限は `DAILY_LIMIT`) |
| ビルドが失敗する | `wrangler.jsonc` の `name` / `functions` フォルダが残っていないか |
