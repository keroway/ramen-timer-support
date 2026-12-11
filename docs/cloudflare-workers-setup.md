# Cloudflare Workers デプロイ手順

このサイトは Cloudflare Workers Static Assets で配信し、GitHub Actions からデプロイする。

| トリガー | workflow | 公開先 |
|---|---|---|
| `main` への push | `deploy.yml`（`wrangler deploy`） | <https://ramentimer.keroway.com> |
| `main` 向け PR | `ci.yml` の `preview`（`wrangler versions upload`） | `https://pr-<番号>-ramen-timer-support.kurokawa-y.workers.dev` |

プライバシーポリシー `https://ramentimer.keroway.com/privacy/` はストアに登録している URL なので、常に 200 を返すこと。

## Secrets と権限

| Secret | 値 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Worker `ramen-timer-support` の Editor 権限を持つ API トークン |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |

## Pages からの切替手順

切替の間は、数分ほどサイトにつながらなくなる。ストア審査の期間は避ける。

1. Pages プロジェクト `ramen-timer-support` → Custom domains で `ramentimer.keroway.com` を外す
2. DNS に `ramentimer` の CNAME が残っていれば削除する
3. このブランチで手元から `pnpm run build && pnpm exec wrangler deploy` を実行する
4. `/` と `/privacy/` が 200 を返すことを確認する
5. PR をマージし、`deploy.yml` が成功することを確認する

## 切り戻し

1. Worker の Settings → Domains & Routes で `ramentimer.keroway.com` を外す
2. Pages の Custom domains に付け直す
3. 切替の PR をマージ済みなら revert する

Pages プロジェクトは、Workers での運用が安定するまで削除しない。

## ローカル確認

```bash
pnpm install
pnpm run format:check
pnpm run check
pnpm run check:contrast
pnpm run check:contrast:test
pnpm run check:csp:test
pnpm run check:links:test
pnpm run build
pnpm run a11y
pnpm run preview
```

`public/_headers` はビルド時に `dist/_headers` へコピーされ、Workers Static Assets がレスポンスヘッダーとして適用する。
