# まてた！ラーメンタイマー — Support

[まてた！ラーメンタイマー](https://ramentimer.keroway.com) の公式サポート・プライバシーポリシーサイトです。App Store / Google Play のサポート URL 要件を満たすための静的サイトで、アプリ本体のコードはこのリポジトリには含みません。

- Support: <https://ramentimer.keroway.com>
- Privacy policy: <https://ramentimer.keroway.com/privacy/>
- Contact: `app@keroway.com`
- アプリ本体: [`ramen-timer`](https://github.com/keroway/ramen-timer)（PWA, React） / [`ramen-timer-mobile`](https://github.com/keroway/ramen-timer-mobile)（Expo）

## 技術スタック

| 領域 | 採用技術 |
|---|---|
| フレームワーク | [Astro](https://astro.build/)（`output: "static"` で完全静的サイトを生成） |
| 言語 | TypeScript（`astro/tsconfigs/strict`） |
| Lint / Format | [Biome](https://biomejs.dev/)（`*.ts` / `*.js` / `*.mjs` / `*.json`）+ [Prettier](https://prettier.io/) + `prettier-plugin-astro`（`*.astro` / `*.css`） |
| ホスティング | Cloudflare Workers Static Assets |
| Node バージョン | [`.nvmrc`](.nvmrc) を参照（CI・ローカルとも同じソースを使用） |

依存パッケージは全て完全固定バージョン（`^` なし）で管理し、[Renovate](.github/renovate.json5) が更新を検知します。

## セットアップと開発

```bash
pnpm install
pnpm run dev
```

| コマンド | 内容 |
|---|---|
| `pnpm run dev` | 開発サーバーを起動 |
| `pnpm run build` | プロダクションビルド（`astro build`、出力先は `dist/`） |
| `pnpm run preview` | ビルド済み `dist/` をプレビュー |
| `pnpm run check` | `astro check`（TypeScript・`.astro` の型/整合性チェック） |
| `pnpm run check:contrast` | `global.css` の CTA ボタン配色が WCAG AA (4.5:1) を満たすか静的に検証 |
| `pnpm run check:contrast:test` | `check-contrast.mjs` 自体の回帰テスト（CSS 解析・文字色前提の見逃し防止） |
| `pnpm run check:csp:test` | `check-csp-scripts.mjs`（CSP `script-src 'self'` に反する script の検知）の回帰テストと、`cloudflare.config.ts` の配信設定（カスタム 404・公開先）の検査、`pnpm-workspace.yaml` の `overrides` の上限が下限と同一メジャー（0.x は同一 minor）に収まることの検査（#529） |
| `pnpm run check:links:test` | `check-internal-links.mjs`（内部リンク切れの検知）の回帰テスト |
| `pnpm run lint` | `biome ci`（`*.ts` / `*.js` / `*.mjs` / `*.json` の Lint + フォーマット崩れ検出） |
| `pnpm run format` | Biome + Prettier で全対象ファイルを整形 |
| `pnpm run format:check` | `format` の内容を変更せずに検証（CI で使用） |
| `pnpm run a11y` | `html-validate` で `dist/**/*.html` のアクセシビリティ回帰を検知し、CSP に反する script、CSS の `url()` / `@import` の別オリジン参照・参照切れ、内部リンク切れ、`og:image` の参照切れも拒否（`build` 後の `dist/` が対象） |
| `pnpm run generate:og-image` | `assets/og-image.svg` から `public/og-image.png`（1200x630）を生成 |

PR 前に次のコマンドを通すこと（CI と同じ）:

```bash
pnpm run format:check && pnpm run check && pnpm run check:contrast && pnpm run check:contrast:test && pnpm run check:csp:test && pnpm run check:links:test && pnpm run build && pnpm run a11y
```

## ディレクトリ構成

```text
src/
├── layouts/BaseLayout.astro   # 全ページ共通レイアウト（title/description は必須 props）
├── pages/                     # index.astro / privacy.astro / 404.astro の3枚のみ
└── styles/global.css          # 唯一のスタイルシート（BaseLayout が import）
public/
├── _headers                   # セキュリティヘッダー
├── favicon.svg                # サイトアイコン
└── robots.txt                 # sitemap-index.xml を参照
docs/cloudflare-workers-setup.md # デプロイ・切り戻しの手順
```

ページを追加する場合は `src/pages/*.astro` に `BaseLayout` を被せた 1 ファイルで完結させます（コンポーネント分割はしていません）。CSS は `src/styles/global.css` に集約し、コンポーネント単位・scoped スタイルやインライン `style` 属性は使いません（`public/_headers` の CSP が `style-src 'self'` のみで `'unsafe-inline'` を許可していないため）。

## CI / デプロイ

- Pull request: [`ci.yml`](.github/workflows/ci.yml)（Biome + Prettier のフォーマットチェック、`astro check`、コントラスト検査（`check:contrast`）と検査スクリプトの回帰テスト（`check:contrast:test` / `check:csp:test` / `check:links:test`）、build、`pnpm run a11y`（`html-validate` によるアクセシビリティ回帰チェック））、[`gitleaks.yml`](.github/workflows/gitleaks.yml)（secret scan、org 共通の reusable workflow）、[`osv-scan.yml`](.github/workflows/osv-scan.yml)（依存脆弱性スキャン、パスフィルタなしで全 PR で無条件に実行）。[`workflow-lint.yml`](.github/workflows/workflow-lint.yml) は `.github/workflows/**` / `**/*.sh` を変更する PR、`main` への push、週次の schedule、手動実行（`workflow_dispatch`）で実行
- Pull request のプレビュー: `ci.yml` の `preview` ジョブ（Preview Deploy）が、フォーマットチェックと build 系ジョブの成功後に `cf workers versions create` を実行し、プレビュー URL を PR にコメントする。fork、Renovate、Dependabot の PR では実行しない
- `main` への push: [`deploy.yml`](.github/workflows/deploy.yml) が build 後、Cloudflare Workers（`ramen-timer-support`）へデプロイ
- 依存関係の更新提案: [`renovate.json5`](.github/renovate.json5)（npm / GitHub Actions、週次。minor / patch はグループ化、major は個別 PR）。PR も [Dependency Dashboard](https://docs.renovatebot.com/key-concepts/dashboard/) も通常どおり出る（適用は意図的に行う）
- 脆弱性由来の更新: Dependabot security updates（リポジトリ設定側の機能で `.github/dependabot.yml` は不要）
- デプロイ先: <https://ramentimer.keroway.com>

セットアップと切り戻しの手順は [docs/cloudflare-workers-setup.md](docs/cloudflare-workers-setup.md) を参照してください。

## プライバシーポリシーを改訂する場合

`src/pages/privacy.astro` は日英併記の1ページ構成で、日本語セクション・English セクションの見出しが1〜7で対応しています。改訂時は**両言語 + 冒頭の `lastUpdated` 定数**を必ず同時に更新してください。

## コミット規約

[Conventional Commits](https://www.conventionalcommits.org/)（subject は日本語）。`main` への直 push はせず PR 経由で行います。

## License

[MIT](LICENSE)
