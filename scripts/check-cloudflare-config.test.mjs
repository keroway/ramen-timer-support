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
const readWorkflow = (file) =>
  readFileSync(
    new URL(`../.github/workflows/${file}`, import.meta.url),
    "utf8"
  );

const deployRun = "run: pnpm exec cf deploy dist";
const previewRun =
  // biome-ignore lint/suspicious/noTemplateCurlyInString: workflow の shell 展開をそのまま照合する
  'run: pnpm exec cf workers versions create dist --preview-alias "pr-${PR_NUMBER}"';

// 別名 pr-<番号> は PR コメントの URL と対で決まるので、番号の渡し元と URL も固定する。
const previewNumber =
  // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions の式をそのまま照合する
  "PR_NUMBER: ${{ github.event.pull_request.number }}";
const previewUrl =
  // biome-ignore lint/suspicious/noTemplateCurlyInString: GitHub Actions の式をそのまま照合する
  "https://pr-${{ github.event.pull_request.number }}-ramen-timer-support.kurokawa-y.workers.dev";

const expectedLines = {
  "deploy.yml": [deployRun],
  "ci.yml": [previewNumber, previewRun, previewUrl],
};

// 部分一致では末尾の引数追加やコメント化を見逃すため、行全体を照合する (#512)。
const checkWorkflow = (file, workflow) => {
  const lines = workflow.split("\n").map((line) => line.trim());
  for (const expected of expectedLines[file]) {
    assert.ok(lines.includes(expected), `${file}: ${expected}`);
  }
  if (file !== "ci.yml") return;
  // env は別ステップに効かないので、番号の渡し元は配信コマンドと同じステップに限る。
  const uploadStep = workflow
    .split(/\n(?= {6}- )/)
    .map((step) => step.split("\n").map((line) => line.trim()))
    .find((step) => step.includes(previewRun));
  assert.ok(uploadStep.includes(previewNumber), `${file}: ${previewNumber}`);
};

for (const file of Object.keys(expectedLines)) {
  test(`${file} が dist を配信する`, () => {
    checkWorkflow(file, readWorkflow(file));
  });
}

test("ci.yml の番号の渡し元を別ステップへ移すと失敗する (#512)", () => {
  const workflow = readWorkflow("ci.yml");
  const numberLine = `          ${previewNumber}\n`;
  const mutated = workflow
    .replace(numberLine, "")
    .replace(
      "      - run: pnpm run build\n      - name: Upload preview version\n",
      (steps) =>
        steps.replace(
          "      - name:",
          () => `        env:\n${numberLine}      - name:`
        )
    );
  assert.equal(mutated.split(previewNumber).length, 2, "移動先がない");
  assert.ok(
    mutated.indexOf(previewNumber) < mutated.indexOf("Upload preview version"),
    "改変が適用されていない"
  );
  assert.throws(() => checkWorkflow("ci.yml", mutated), {
    name: "AssertionError",
  });
});

for (const [label, file, from, to] of [
  ["別名の値の変更", "ci.yml", previewRun, previewRun.replace("pr-", "rc-")],
  [
    "別名の番号の渡し元の変更",
    "ci.yml",
    previewNumber,
    previewNumber.replace("pull_request.number", "run_id"),
  ],
  [
    "PR コメントの URL 接頭辞の変更",
    "ci.yml",
    previewUrl,
    previewUrl.replace("pr-", "rc-"),
  ],
  ["行末への引数追加", "deploy.yml", deployRun, `${deployRun} --dry-run`],
  ["行末への引数追加", "ci.yml", previewRun, `${previewRun} --dry-run`],
  ["別ディレクトリ名への変更", "deploy.yml", deployRun, `${deployRun}-old`],
  [
    "run 行のコメント化",
    "deploy.yml",
    deployRun,
    `# ${deployRun}\n        run: echo skip`,
  ],
  [
    "run 行のコメント化",
    "ci.yml",
    previewRun,
    `# ${previewRun}\n        run: echo skip`,
  ],
]) {
  test(`${file} の${label}は失敗する (#512)`, () => {
    const workflow = readWorkflow(file);
    const mutated = workflow.replace(from, () => to);
    assert.notEqual(mutated, workflow, "改変が適用されていない");
    assert.throws(() => checkWorkflow(file, mutated), {
      name: "AssertionError",
    });
  });
}
