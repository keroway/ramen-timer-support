// Cloudflare Workers Static Assets の設定。手順は docs/cloudflare-workers-setup.md。
// 配信ディレクトリはここではなく cf の引数（cf deploy dist）で指定する。
import { defineConfig } from "cf/config";

export default defineConfig({
  worker: {
    name: "ramen-timer-support",
    compatibilityDate: "2026-11-01",
    // 本番はカスタムドメインだけで公開する。PR プレビューは previewUrls を使う。
    workersDev: false,
    previewUrls: true,
    domains: ["ramentimer.keroway.com"],
    assets: { notFoundHandling: "404-page" },
  },
});
