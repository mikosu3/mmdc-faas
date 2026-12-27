# MMDクレジット(サーバーレス版)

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
npm run typecheck
npm run test:e2e                      # ブラウザテスト(ファイルのドラッグ＆ドロップ)
```

ブラウザテストは、パソコンに入っているブラウザ(WindowsはEdge、それ以外はChrome)を使います。
環境変数 `E2E_CHANNEL` で変更できます。専用のDBを使うため、開発用のDBには影響しません。

## デプロイ

1. `npx wrangler login`
2. `npx wrangler d1 create mmdc` を実行し、表示された `database_id` を `wrangler.jsonc` に書く
3. `npm run db:migrate:remote`
4. X Developer PortalでOAuth 2.0(Web App / Confidential client)を有効にし、コールバックURLに `https://<ホスト名>/auth/twitter/callback` を登録する
5. `npx wrangler secret put X_CLIENT_ID` と `npx wrangler secret put X_CLIENT_SECRET`
6. `npm run deploy`

`DEV_LOGIN_UID` は本番に設定しないでください。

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
ローカルのDBを変更するときは `--remote` を `--local` に変えてください。旧環境からデータを移行した場合、管理者の権限も引き継がれます。

## 旧環境からのデータ移行

旧サービスへの書き込みを止めてから実施します。移行先は `db:migrate:remote` を済ませた空のDBにしてください(`seeds/dev.sql` は流さない)。

```sh
# 旧サーバー
mysqldump --default-character-set=utf8 --single-transaction <DB名> > mmdc.sql

# 手元。テーブルごとのSQLが dump/d1 に参照順の連番で出力される
npm run convert-dump -- mmdc.sql
for f in dump/d1/*.sql; do npx wrangler d1 execute DB --remote --file="$f" || break; done
```

変換時に表示される件数と、移行後の `SELECT COUNT(*)` が一致することを確認します。
旧サーバーの `save_dir_path` にあるアップロード済みファイルは移行不要です。必要な情報はDBに入っています。

ダンプには利用者の情報が含まれます。`dump/` とリポジトリ直下の `*.sql` はgitの対象外ですが、作業後は削除してください。

## ライセンス

ソースコードは [MIT License](LICENSE) です。

**イラスト・アイコンなどの画像(`public/images/` と `public/favicon.ico`)はMIT Licenseの対象外です。** 画像の再配布や、ほかの用途での利用は許可していません。フォークして公開する場合は、別の画像に差し替えてください。
各サービスのロゴの権利は、それぞれの権利者にあります。
