#!/usr/bin/env node
// プライバシーポリシーの本文が変わったのに最終更新日が据え置かれることを防ぐ (#503)。
// build 後の dist/privacy/index.html にある日英の <section lang> の表示テキストを
// ハッシュ化し、PINNED の日付とハッシュの組と照合する。ポリシーを改訂したら
// src/pages/privacy.astro の lastUpdated と PINNED の両方を更新する。

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const PINNED = {
  lastUpdated: "2026-06-07",
  hash: "056b69b5bb0b3256657e4e483525262896adb12671d7c053df806833df2b5d46",
};

const PAGE = fileURLToPath(
  new URL("../dist/privacy/index.html", import.meta.url)
);

// 前後で空白の有無が変わっても本文は同じとみなすタグ。
const BLOCK_TAG = /<\/?(?:br|div|h[1-6]|li|ol|p|section|ul)\b[^>]*>/gi;

// 日本語の文字の前後の空白は、ソースの改行位置で増減するので除く。
const CJK = "[\\u3000-\\u30ff\\u3400-\\u9fff\\uff00-\\uffef]";
const CJK_SPACE = new RegExp(`(?<=${CJK}) | (?=${CJK})`, "g");

const NAMED_REFS = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

// 同じ表示になる書き方の違いでは失敗させないよう、文字参照を復号する。
function decodeRefs(text) {
  return text.replace(
    /&(?:#[xX]([\da-fA-F]+)|#(\d+)|(amp|lt|gt|quot|apos|nbsp));/g,
    (_, hex, dec, name) =>
      name
        ? NAMED_REFS[name]
        : String.fromCodePoint(Number.parseInt(hex ?? dec, hex ? 16 : 10))
  );
}

function sectionText(html, lang) {
  const match = new RegExp(
    `<section\\b[^>]*\\slang="${lang}"[^>]*>([\\s\\S]*?)</section>`
  ).exec(html);
  if (match === null) throw new Error(`<section lang="${lang}"> がありません`);
  // 入れ子にすると最初の </section> より後ろが検査から漏れる。
  if (/<section\b/i.test(match[1])) {
    throw new Error(`<section lang="${lang}"> の入れ子には対応していません`);
  }
  // タグを除いてから復号する (先に復号すると "&lt;" がタグに見える)。
  return decodeRefs(match[1].replace(BLOCK_TAG, " ").replace(/<[^>]*>/g, ""))
    .replace(/[\t\n\f\r ]+/g, " ")
    .replace(CJK_SPACE, "")
    .trim();
}

export function readPolicy(source) {
  // コメント内のタグを本物と数えないよう、最初に除く。
  const html = source.replace(/<!--[\s\S]*?-->/g, "");
  const lastUpdated = /<time\b[^>]*\sdatetime="([^"]*)"/.exec(html)?.[1];
  const text = ["ja", "en"].map((lang) => sectionText(html, lang)).join("\n");
  return {
    lastUpdated,
    hash: createHash("sha256").update(text).digest("hex"),
  };
}

// 問題がなければ null。
export function checkPrivacyDate(html, pinned) {
  const { lastUpdated, hash } = readPolicy(html);
  if (lastUpdated === pinned.lastUpdated && hash === pinned.hash) return null;
  const reason =
    hash === pinned.hash
      ? "最終更新日が固定値と一致しません"
      : "本文が固定値から変わっています。src/pages/privacy.astro の lastUpdated を改訂日にしてください";
  return `${reason}。scripts/check-privacy-date.mjs の PINNED を { lastUpdated: "${lastUpdated}", hash: "${hash}" } に更新してください`;
}

function main() {
  const error = checkPrivacyDate(readFileSync(PAGE, "utf8"), PINNED);
  if (error !== null) {
    console.error(`dist/privacy/index.html: ${error}`);
    process.exit(1);
  }
  console.log("プライバシーポリシーの最終更新日検査: OK");
}

if (import.meta.main) main();
