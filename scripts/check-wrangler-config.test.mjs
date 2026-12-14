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
  // ci.yml の PR コメントはプレビュー URL にこの Worker 名を直接埋め込む (#446)。
  assert.equal(config.name, "ramen-timer-support", "name");
  // html_handling などの追加でも配信が変わるため、assets は丸ごと比較する (#461)。
  assert.deepEqual(
    config.assets,
    { directory: "./dist", not_found_handling: "404-page" },
    "assets"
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
  "assets.html_handling": (config) => {
    config.assets.html_handling = "none";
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
      // assets.* は丸ごと比較するので、失敗文は "assets" になる。
      (error) => error.message.includes(key.split(".")[0])
    );
  });
}

// "name" は他の失敗文にも含まれうるので、失敗文の先頭で照合する。
for (const [label, name] of [
  ["変更", "ramen-timer-support-typo"],
  ["欠落", undefined],
]) {
  test(`name の${label}は失敗する (#446)`, () => {
    const config = { ...parseJsonc(source), name };
    assert.throws(() => checkWranglerConfig(config), { message: /^name\b/ });
  });
}

test("コメント除去は文字列内の // を壊さない (#440)", () => {
  assert.deepEqual(
    parseJsonc('{ /* a */ "url": "https://example.com/*x*/" } // b'),
    { url: "https://example.com/*x*/" }
  );
});
