# トークプロフィールメーカー

年齢・種族・性格などをえらぶだけで、キャラクターとユーザーのプロフィール文を作るサイトです。
画像生成(AI)とカテゴリー追加リクエストのフォームつき。GitHub と Cloudflare Pages だけで動きます。

```
profile-maker/
├─ index.html              … サイト本体(1ファイル)
├─ functions/
│   └─ api/
│       └─ [[path]].js     … 画像生成・リクエスト受付(ファイル名はこのまま)
└─ README.md               … このファイル
```

`functions` フォルダは、必ずリポジトリの一番上に置きます。

---

## 1. GitHub にあげる

1. GitHub で新しいリポジトリを作る(名前は自由。Private でも可)
2. このフォルダの中身(`index.html`、`functions`、`README.md`)をリポジトリの一番上にあげる
   - GitHub の画面の「Add file」→「Upload files」にドラッグしてもOK
   - `functions/api/[[path]].js` のフォルダ構成が崩れていないか確認する

## 2. Cloudflare Pages とつなぐ

1. Cloudflare ダッシュボードの「Workers & Pages」→「Create」→「Pages」→「Connect to Git」
2. 先ほどのリポジトリを選ぶ
3. ビルド設定
   - Framework preset: `None`
   - Build command: 空のまま
   - Build output directory: `/`
4. 「Save and Deploy」
5. `プロジェクト名.pages.dev` でサイトが開けばOK(この時点では画像生成とリクエストはまだ動きません)

## 3. 画像生成とリクエスト保存の設定

Pages プロジェクトの「Settings」で設定します。**設定したら、必ず再デプロイ**してください(Deployments から「Retry deployment」、または何かをpush)。

### 3-1. KV(リクエストの保存先)を作る
1. ダッシュボードの「Storage & Databases」→「KV」→「Create」で、名前は何でもよいので作る

### 3-2. Bindings(つなぎ込み)
「Settings」→「Bindings」→「Add」

| 種類 | 変数名(この通りに) |
|---|---|
| KV namespace | `REQUESTS`(3-1で作ったものを選ぶ) |
| Workers AI | `AI` |

Workers AI が選択肢に見当たらないときは、別の Worker で動かす方法に切り替えられます。そのときは相談してください。

### 3-3. Variables and Secrets
「Settings」→「Variables and Secrets」

| 名前 | 内容 | 種類 |
|---|---|---|
| `ADMIN_TOKEN` | 自分だけが知っている長い合言葉 | Secret |
| `TURNSTILE_SECRET` | 4章で作るシークレットキー | Secret |
| `DAILY_LIMIT` | 1日の画像生成の上限(省略時 100) | 任意 |
| `IP_HOURLY_LIMIT` | 1人あたり1時間の上限(省略時 10) | 任意 |
| `ALLOWED_ORIGIN` | サイトのURL(カンマ区切りで複数可) | 任意 |

無料枠(Workers AI は1日10,000ニューロン)は、画像だと数十枚で尽きることがあります。
最初は `DAILY_LIMIT` を 30 くらいにして、様子を見るのがおすすめです。

## 4. ロボット認証(Turnstile)

1. ダッシュボードの「Turnstile」→「Add widget」
2. Hostname にサイトのドメイン(例: `プロジェクト名.pages.dev`)を入れる
3. 出てきた **サイトキー** を `index.html` の先頭にある `TURNSTILE_SITEKEY` に入れる
4. 出てきた **シークレットキー** を 3-3 の `TURNSTILE_SECRET` に入れる
5. 独自ドメインをつなぐときは、そのドメインも Hostname に足す

`TURNSTILE_SECRET` を入れないと、認証が行われません。公開前に必ず設定してください。

## 5. 広告(Google AdSense)

1. AdSense に登録し、サイトを追加して審査を受ける(プライバシーポリシーのページが必要になることが多いです)
2. 審査が通ったら、広告ユニットを2つ作る(フォーム下用、ページ下用)
3. `index.html` の先頭の設定に入れる
   - `ADSENSE_CLIENT` … `ca-pub-` から始まる発行者ID
   - `ADSENSE_SLOT_MAIN` … フォーム下の広告ユニットのスロットID
   - `ADSENSE_SLOT_FOOT` … ページ下の広告ユニットのスロットID
4. AdSense から指示される `ads.txt` を、`index.html` と同じ場所(リポジトリの一番上)に置く

IDを入れるまでは広告は表示されません。

## 6. 設定が必要な場所(index.html の先頭)

```js
var CONFIG={
  API_BASE:"/api",        // そのままでOK
  TURNSTILE_SITEKEY:"",   // 4章のサイトキー
  ADSENSE_CLIENT:"",      // 5章
  ADSENSE_SLOT_MAIN:"",   // 5章
  ADSENSE_SLOT_FOOT:""    // 5章
};
```

## 7. 動作確認

1. サイトを開いて、項目をえらび、右側にプロフィールが出ることを確認
2. ページの一番下の「画像をつくる」で「画像を作る」を押し、画像が出ることを確認(最初の1枚は本物で必ず試す)
3. ページ下の「カテゴリーの追加をリクエスト」から1件送る

## 8. 届いたリクエストを見る

- ダッシュボードの KV の画面で、`req:` から始まるキーを見る
- または、次のコマンドで一覧を取得できます(合言葉は `ADMIN_TOKEN`)

```
curl -H "Authorization: Bearer 合言葉" https://サイトのURL/api/requests
```

## うまくいかないとき

| 症状 | 見るところ |
|---|---|
| 画像が出ない・エラーになる | AI の Binding と、再デプロイしたか / `DAILY_LIMIT` を超えていないか |
| 「ロボットでないことを確認してください」が消えない | サイトキーと Hostname が合っているか |
| リクエストが送れない | `REQUESTS` の Binding と、再デプロイしたか |
| `/api/...` が 404 | `functions/api/[[path]].js` の場所と名前、`functions` がリポジトリの一番上にあるか |

## 注意

- 入力したプロフィールの内容は、利用者のブラウザにだけ保存されます
- 画像生成のプロンプトは Cloudflare に送られます
- NSFW系の言葉を含むプロンプトは、サイトとサーバーの両方で拒否します
