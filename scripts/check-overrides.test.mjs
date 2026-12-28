#!/usr/bin/env node
// pnpm-workspace.yaml の overrides の上限が下限と同一メジャーに収まることの回帰検査 (#529)。
// Renovate は値の上限を次のメジャーへ広げる更新を出すため、CI で落とす。
// 0.x は minor を破壊的変更の単位とする。

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// yaml パーサーは依存に無いので行単位で読む。読めない行は黙って飛ばさず失敗させる。
const readOverrides = (yaml) => {
  const lines = yaml.split("\n");
  const start = lines.indexOf("overrides:");
  assert.notEqual(start, -1, "overrides ブロックが無い");

  const entries = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line) && !line.startsWith("#")) break;
    if (/^\s*(#.*)?$/.test(line)) continue;
    const match = line.match(/^ {2}"([^"]+)": "([^"]+)"$/);
    assert.ok(match, `読めない行: ${line}`);
    entries.push([match[1], match[2]]);
  }
  return entries;
};

const checkUpperBound = ([selector, range]) => {
  const match = range.match(/^>=(\d+)\.(\d+)\.\d+ <(\d+)(?:\.(\d+))?$/);
  assert.ok(match, `${selector}: ">=x.y.z <上限" の形ではない: ${range}`);
  const [, major, minor, upperMajor, upperMinor = "0"] = match;
  const expected =
    major === "0" ? [0, Number(minor) + 1] : [Number(major) + 1, 0];
  assert.deepEqual(
    [Number(upperMajor), Number(upperMinor)],
    expected,
    `${selector}: 上限が同一メジャーを超えている: ${range}`
  );
};

test("overrides の上限は下限と同一メジャーに収まる (#529)", () => {
  const entries = readOverrides(
    readFileSync(new URL("../pnpm-workspace.yaml", import.meta.url), "utf8")
  );
  assert.notEqual(entries.length, 0, "overrides が空");
  for (const entry of entries) checkUpperBound(entry);
});

for (const range of [">=4.3.2 <6", ">=0.35.5 <0.37", ">=1.2.2"]) {
  test(`${range} は失敗する (#529)`, () => {
    assert.throws(() => checkUpperBound(["pkg", range]));
  });
}
