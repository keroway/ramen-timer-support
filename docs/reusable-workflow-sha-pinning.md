# reusable workflow の SHA ピン化と更新手順

`.github/workflows/` から `keroway/.github` の reusable workflow を呼び出す箇所は、
可変参照の `@main` ではなく `keroway/.github` の commit SHA に固定している
（keroway/agent-assets#317）。`@main` のままだと、呼び出し元を変更しなくても
`keroway/.github` 側の `main` 更新で次回実行時の検査・ラベル除去ロジックが変わってしまう。

対象:

- `.github/workflows/osv-scan.yml`
- `.github/workflows/gitleaks.yml`
- `.github/workflows/workflow-lint.yml`
- `.github/workflows/ci-failure-issue.yml`

## SHA の更新手順

1. `keroway/.github` のタグと SHA を確認する。
   ```bash
   gh api repos/keroway/.github/tags --jq '.[] | .name + " " + .commit.sha'
   ```
2. 対象コミットの diff をレビューする (`gh api repos/keroway/.github/commits/<SHA>`
   や `git -C ../keroway/.github log -p` で内容を確認)。
3. レビュー済みの SHA で、上記ファイルの `uses:` 行末尾を更新する
   (`@<旧SHA>` → `@<新SHA>`)。末尾のコメントはタグ名（例: `# v1.0.0`）にする。
4. リポジトリの通常の検証（lint / typecheck / test 相当）を通す。
5. PR を作成し、CI が green であることを確認してからマージする。

## Renovate との関係

このリポジトリの依存更新は Renovate（`.github/renovate.json5`）が担う。osv-scan / gitleaks / workflow-lint の
参照は `keroway/.github v1.0.0` として検出されている（Dependency Dashboard、#81）。
ただし 2026-12-08 時点でタグは `v1.0.0` のみで、Renovate がこの SHA ピンの更新 PR を
作った実績はまだ確認していない。新しいタグを切っても更新 PR が出ない場合は、
上記の手動手順で追従する。Renovate が PR を出した場合も、マージ前に手順 2 の
diff レビューを行う。
