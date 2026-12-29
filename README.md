# MMDクレジット(サーバーレス版)

[![CI](https://github.com/mikosu3/mmdc-faas/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/mikosu3/mmdc-faas/actions/workflows/ci.yml)

MikuMikuDanceで利用したモデルやアクセサリの情報をまとめるサービスです。
Rails版 [mmdc](https://github.com/mikosu3/mmdc) をTypeScriptで書き直し、Cloudflare Workersで動かします。

| 役割 | Rails版 | この版 |
| --- | --- | --- |
| アプリ | Rails 5.1 | Workers + Hono(TSXのサーバー描画) |
| DB | MySQL 5.5 | D1(SQLite) |
| アップロードファイル | ローカルディスク | 保存しない(解析結果だけをDBに登録) |
| ログイン | Twitter OAuth 1.0a | X OAuth 2.0(PKCE) |

## ローカルで動かす

Node.js 22以上が必要です。

```sh
npm install
cp .dev.vars.example .dev.vars
npm run db:migrate:local
npm run db:seed:local
npm run dev
```

<http://localhost:8787/auth/dev> を開くと、Xの設定なしで開発用の管理者としてログインできます(localhost限定)。

```sh
npm test                              # 全テスト
npx vitest run test/lib.test.ts       # ファイル単位
npx vitest run -t 'zipの内容'          # テスト名で絞り込み
npm run test:coverage                 # カバレッジ(ブラウザテストは含まない)
npm run lint                          # Biome
npm run typecheck
npm run test:e2e                      # ブラウザテスト(ファイルのドラッグ＆ドロップ)
```

ブラウザテストは、パソコンに入っているブラウザ(WindowsはEdge、それ以外はChrome)を使います。
環境変数 `E2E_CHANNEL` で変更できます。専用のDBを使うため、開発用のDBには影響しません。

`main` へのプッシュとプルリクエストでは、GitHub Actionsが同じ確認を自動で行います([ci.yml](.github/workflows/ci.yml))。

## デプロイ

### 初回

1. `npx wrangler login`
2. `npx wrangler d1 create mmdc` を実行し、表示された `database_id` を `wrangler.jsonc` に書く
3. `npm run db:migrate:remote`
4. X Developer PortalでOAuth 2.0(Web App / Confidential client)を有効にし、コールバックURLに `https://<ホスト名>/auth/twitter/callback` を登録する
5. `npx wrangler secret put X_CLIENT_ID` と `npx wrangler secret put X_CLIENT_SECRET`
6. `npm run deploy`

`DEV_LOGIN_UID` は本番に設定しないでください。

### 2回目以降

GitHubでリリースを作り、**Publish release** を押すと、そのタグの内容が本番にデプロイされます([deploy.yml](.github/workflows/deploy.yml))。
CIと同じ確認にすべて通ってから、D1のマイグレーション、デプロイの順に実行します。プレリリースも対象です。下書きの保存だけではデプロイされません。
`monitor/` は対象外なので、変えたときは `npm run deploy:monitor` を実行してください。

事前に次の設定が必要です。

1. CloudflareでAPIトークンを作る。テンプレート「Edit Cloudflare Workers」に、アカウントの権限「D1: Edit」を加え、対象をこのサイトのアカウントとドメインに絞る
2. GitHubの Settings → Environments で `production` を作り、デプロイできる対象(Deployment branches and tags)をリリース用のタグ(例: `v*`)に絞る
3. `production` のEnvironment secretsに `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID`(`npx wrangler whoami` で確認できる)を登録する

## 死活監視

サイト本体とは別のWorker(`monitor/`)が5分ごとにトップページを確認し、2回続けて失敗したときと復旧したときにメールで知らせます。

1. Cloudflareの管理画面のEmail Serviceで、送信元のドメインをEmail Sendingに登録する
2. `npx wrangler kv namespace create mmdc-monitor-state` を実行し、表示された `id` を `monitor/wrangler.jsonc` に書く。`TARGET_URL` と `ALERT_FROM` も環境に合わせる
3. `npm run deploy:monitor`
4. `npx wrangler secret put ALERT_TO --config monitor/wrangler.jsonc` で通知先のメールアドレスを登録する

## 管理者の設定

管理者は、お知らせの登録とユーザーの管理(BANなど)ができます。権限は画面からは変更できないため、DBを直接変更します。

1. 管理者にする人が、一度サイトにログインする
2. 次のコマンドを実行する(`ユーザー名` はXのユーザー名。@は付けない)

```sh
npx wrangler d1 execute DB --remote --command "UPDATE users SET is_admin = 1 WHERE screen_name = 'ユーザー名'"

# 現在の管理者を確認する
npx wrangler d1 execute DB --remote --command "SELECT id, screen_name, name FROM users WHERE is_admin = 1"
```

権限を外すときは `is_admin = 0` にします。どちらも、次に画面を開いたときから反映されます。
ローカルのDBを変更するときは `--remote` を `--local` に変えてください。

## ライセンス

ソースコードは [MIT License](LICENSE) です。

**イラスト・アイコンなどの画像(`public/images/` と `public/favicon.ico`)はMIT Licenseの対象外です。** 画像の再配布や、ほかの用途での利用は許可していません。フォークして公開する場合は、別の画像に差し替えてください。
各サービスのロゴの権利は、それぞれの権利者にあります。
