# Cloudflare Workers デプロイ手順

このサイトは Cloudflare Workers Static Assets で配信し、GitHub Actions からデプロイする。

| トリガー | workflow | 公開先 |
|---|---|---|
| `main` への push | `deploy.yml`（`cf deploy dist`） | <https://ramentimer.keroway.com> |
| `main` 向け PR（fork、Renovate、Dependabot の PR は除く） | `ci.yml` の `preview`（`cf workers versions create`） | `https://pr-<番号>-ramen-timer-support.kurokawa-y.workers.dev` |

プライバシーポリシー `https://ramentimer.keroway.com/privacy/` はストアに登録している URL なので、常に 200 を返すこと。

## Secrets と権限

| Secret | 値 |
|---|---|
| `CLOUDFLARE_API_TOKEN` | Worker `ramen-timer-support` の Editor 権限を持つ API トークン |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account ID |

## 切り戻し

Pages から Workers への切替は完了済み（[#438](https://github.com/keroway/ramen-timer-support/issues/438)）。Pages に戻す場合は次の手順を使う。

切替の PR（[#439](https://github.com/keroway/ramen-timer-support/pull/439)）は revert しない。後続の変更と競合し、解消しても `check:csp:test` が失敗する構成が残るため、下の手順で差分を作る。

1. Worker の Settings → Domains & Routes で `ramentimer.keroway.com` を外す
2. Pages の Custom domains に付け直す。この時点の配信内容は、Pages に最後にデプロイしたもの（手順 4 のマージで最新になる）
3. `CLOUDFLARE_API_TOKEN` に Cloudflare Pages の Edit 権限を付ける（Worker の権限だけでは Pages にデプロイできない）
4. 次のファイル操作を 1 つの PR にまとめ、CI の成功後にマージする
5. `deploy.yml` の成功と、`/` と `/privacy/` が 200 を返すことを確認する

Pages プロジェクトは、Workers での運用が安定するまで削除しない。

### 手順 4 のファイル操作

配信の構成:

- `.github/workflows/deploy.yml`: `Deploy` ステップの `run` を次の行に置き換える（`cf` は Pages へのデプロイに対応していないため wrangler を使う）。`--commit-message` は、Pages のデプロイ API が非 ASCII のコミットメッセージを拒否するため必須

  ```yaml
  run: pnpm dlx wrangler@4.175.0 pages deploy dist --project-name=ramen-timer-support --commit-hash="$GITHUB_SHA" --commit-message="$GITHUB_SHA"
  ```

- `.github/workflows/ci.yml`: `preview` ジョブ全体を削除する
- `cloudflare.config.ts` と `scripts/check-cloudflare-config.test.mjs` を削除する（必ず両方。テストは `cloudflare.config.ts` を読む）
- `package.json`: `check:csp:test` を `node --test scripts/check-csp-scripts.test.mjs scripts/check-overrides.test.mjs` にする（除くのは `check-cloudflare-config.test.mjs` だけ。`check-overrides.test.mjs` は依存の上限検査なので残す）

記述:

- `README.md`: 技術スタック表の「ホスティング」を Cloudflare Pages にする。コマンド表の `check:csp:test` から `cloudflare.config.ts` の検査の説明を消す。「CI / デプロイ」のプレビューの項目を削除し、`main` への push の公開先を Cloudflare Pages にする
- `CLAUDE.md`: 「CI / デプロイ」の `main` push の説明を Cloudflare Pages にする
- このファイル: 冒頭の説明と表、「Secrets と権限」を Pages 向けに直し、この「切り戻し」節と「Workers 内でのロールバック」節を削除する（`cf workers deployments create` は Worker が対象で、Pages の公開内容は戻らない）。「ローカル確認」節末尾の「Workers Static Assets がレスポンスヘッダーとして適用する」は配信元を Cloudflare Pages に直す

## Workers 内でのロールバック

本番に配信した履歴（`deployments list`）から戻したいバージョンの ID を選び、そのバージョンでデプロイを作る。`versions list` には PR プレビューのバージョンも混ざるので使わない。

```bash
pnpm exec cf workers deployments list --worker ramen-timer-support
pnpm exec cf workers deployments create --worker ramen-timer-support --strategy percentage \
  --versions '[{"version_id":"<戻したいバージョンの ID>","percentage":100}]' --dry-run
```

`--dry-run` で内容を確かめてから、外して実行する。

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
