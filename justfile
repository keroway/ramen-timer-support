# keroway 標準 justfile。中身は既存の package.json scripts への薄い委譲のみ。

default:
    @just --list

build:
    pnpm run build

test:
    pnpm run check:contrast:test
    pnpm run check:csp:test
    pnpm run check:links:test

lint:
    pnpm run lint

format:
    pnpm run format

# format:check / lint / typecheck をまとめて実行（コミット前の全通し確認）。
# pnpm run a11y は dist/ のビルドが前提のため、build を含まないこのレシピには含めない（'just a11y' 参照）
check:
    pnpm run format:check
    pnpm run lint
    pnpm run check
    pnpm run check:contrast
    pnpm run check:contrast:test
    pnpm run check:csp:test
    pnpm run check:links:test

# dist/ をビルドしてから a11y（html-validate）チェックを実行
a11y:
    pnpm run build
    pnpm run a11y
