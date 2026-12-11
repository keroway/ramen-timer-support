#!/usr/bin/env node
// wrangler.jsonc の配信設定の回帰検査 (#440)。カスタム 404 と公開先の制御は
// この設定だけが担い、404.html の生成物検査では変更を検出できない。

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// 文字列内の // や /* を残すため、文字列を先にマッチさせてコメントだけを除く。
const parseJsonc = (text) =>
  JSON.parse(
    text.replace(
      /("(?:\\.|[^"\\])*")|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      (_, string) => string ?? ""
    )
  );

const checkWranglerConfig = (config) => {
  assert.equal(config.assets?.directory, "./dist", "assets.directory");
  assert.equal(
    config.assets?.not_found_handling,
    "404-page",
    "assets.not_found_handling"
  );
  assert.equal(config.workers_dev, false, "workers_dev");
  assert.equal(config.preview_urls, true, "preview_urls");
  assert.deepEqual(
    config.routes,
    [{ pattern: "ramentimer.keroway.com", custom_domain: true }],
    "routes"
  );
};

const source = readFileSync(
  new URL("../wrangler.jsonc", import.meta.url),
  "utf8"
);

test("wrangler.jsonc の配信設定が期待どおりである (#440)", () => {
  checkWranglerConfig(parseJsonc(source));
});

const mutations = {
  "assets.directory": (config) => {
    config.assets.directory = "./public";
  },
  "assets.not_found_handling": (config) => {
    delete config.assets.not_found_handling;
  },
  workers_dev: (config) => {
    config.workers_dev = true;
  },
  preview_urls: (config) => {
    config.preview_urls = false;
  },
  routes: (config) => {
    delete config.routes;
  },
};

for (const [key, mutate] of Object.entries(mutations)) {
  test(`${key} を壊した設定は失敗する (#440)`, () => {
    const config = parseJsonc(source);
    mutate(config);
    assert.throws(
      () => checkWranglerConfig(config),
      (error) => error.message.includes(key)
    );
  });
}

test("コメント除去は文字列内の // を壊さない (#440)", () => {
  assert.deepEqual(
    parseJsonc('{ /* a */ "url": "https://example.com/*x*/" } // b'),
    { url: "https://example.com/*x*/" }
  );
});
