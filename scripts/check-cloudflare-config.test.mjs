#!/usr/bin/env node
// cloudflare.config.ts の配信設定の回帰検査 (#440)。カスタム 404 と公開先の制御は
// この設定だけが担い、404.html の生成物検査では変更を検出できない。

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import config from "../cloudflare.config.ts";

const checkWorkerConfig = (worker) => {
  // ci.yml の PR コメントはプレビュー URL にこの Worker 名を直接埋め込む (#446)。
  assert.equal(worker.name, "ramen-timer-support", "name");
  // htmlHandling などの追加でも配信が変わるため、assets は丸ごと比較する (#461)。
  assert.deepEqual(worker.assets, { notFoundHandling: "404-page" }, "assets");
  assert.equal(worker.workersDev, false, "workersDev");
  assert.equal(worker.previewUrls, true, "previewUrls");
  assert.deepEqual(worker.domains, ["ramentimer.keroway.com"], "domains");
};

test("cloudflare.config.ts の配信設定が期待どおりである (#440)", () => {
  checkWorkerConfig(config.worker);
});

const mutations = {
  "assets.notFoundHandling": (worker) => {
    delete worker.assets.notFoundHandling;
  },
  "assets.htmlHandling": (worker) => {
    worker.assets.htmlHandling = "none";
  },
  workersDev: (worker) => {
    worker.workersDev = true;
  },
  previewUrls: (worker) => {
    worker.previewUrls = false;
  },
  domains: (worker) => {
    delete worker.domains;
  },
};

for (const [key, mutate] of Object.entries(mutations)) {
  test(`${key} を壊した設定は失敗する (#440)`, () => {
    const worker = structuredClone(config.worker);
    mutate(worker);
    assert.throws(
      () => checkWorkerConfig(worker),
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
    const worker = { ...config.worker, name };
    assert.throws(() => checkWorkerConfig(worker), { message: /^name\b/ });
  });
}

// 配信ディレクトリは設定ファイルではなく cf の引数で決まるので、workflow 側を検査する。
for (const [file, command] of [
  ["deploy.yml", "pnpm exec cf deploy dist"],
  ["ci.yml", "pnpm exec cf workers versions create dist --preview-alias"],
]) {
  test(`${file} が dist を配信する`, () => {
    const workflow = readFileSync(
      new URL(`../.github/workflows/${file}`, import.meta.url),
      "utf8"
    );
    assert.ok(workflow.includes(`run: ${command}`), file);
  });
}
