import assert from "node:assert/strict";
import { test } from "node:test";
import { checkPrivacyDate, readPolicy } from "./check-privacy-date.mjs";

function page({
  date = "2026-01-01",
  ja = "<h3>1. 収集する情報</h3><p>個人情報を<strong>収集しません</strong>。</p>",
  en = "<h3>1. Information</h3><p>We collect <strong>no data</strong>.</p>",
} = {}) {
  return `<time datetime="${date}">${date}</time><section lang="ja">${ja}</section><section lang="en">${en}</section>`;
}

const pinned = readPolicy(page());

test("固定値と同じ本文と日付は通る", () => {
  assert.equal(checkPrivacyDate(page(), pinned), null);
});

test("日本語の本文だけを変えて日付を据え置くと失敗する", () => {
  const html = page({ ja: "<p>個人情報を収集します。</p>" });
  assert.match(checkPrivacyDate(html, pinned), /本文が固定値から変わって/);
});

test("英語の本文だけを変えて日付を据え置くと失敗する", () => {
  const html = page({ en: "<p>We collect data.</p>" });
  assert.match(checkPrivacyDate(html, pinned), /本文が固定値から変わって/);
});

test("日付だけを変えると固定値の更新を求める", () => {
  const html = page({ date: "2026-02-01" });
  assert.match(checkPrivacyDate(html, pinned), /最終更新日が固定値と一致/);
});

test("改行位置とインデントだけの変更は通る", () => {
  const html = page({
    ja: "\n  <h3>1. 収集する情報</h3>\n  <p>\n    個人情報を\n    <strong>収集しません</strong>。\n  </p>\n",
    en: "\n  <h3>1. Information</h3>\n  <p>\n    We collect\n    <strong>no data</strong>.\n  </p>\n",
  });
  assert.equal(checkPrivacyDate(html, pinned), null);
});

test("コメント内の section タグは入れ子とみなさない", () => {
  const html = page({
    en: "<!-- <section> </section> --><h3>1. Information</h3><p>We collect <strong>no data</strong>.</p>",
  });
  assert.equal(checkPrivacyDate(html, pinned), null);
});

test("文字参照の書き方だけの変更は通る", () => {
  const html = page({
    en: "<h3>1.&#32;Information</h3><p>We&#x20;collect <strong>no&nbsp;data</strong>.</p>",
  });
  assert.equal(checkPrivacyDate(html, pinned), null);
  const amp = readPolicy(page({ en: "<p>A &amp; B</p>" }));
  assert.equal(readPolicy(page({ en: "<p>A &#38; B</p>" })).hash, amp.hash);
});

test("言語セクションの欠落と入れ子は失敗する", () => {
  assert.throws(() => readPolicy('<section lang="ja"></section>'), /lang="en"/);
  const nested = page({ ja: "<section><p>a</p></section><p>b</p>" });
  assert.throws(() => readPolicy(nested), /入れ子/);
});
