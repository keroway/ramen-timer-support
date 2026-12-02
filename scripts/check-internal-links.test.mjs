#!/usr/bin/env node
// check-internal-links.mjs の回帰検査 (#263)。

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { checkInternalLinks, findLinks } from "./check-internal-links.mjs";

const ORIGIN = "https://site.example";

function check(t, files) {
  const dist = mkdtempSync(join(tmpdir(), "links-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, name)), { recursive: true });
    writeFileSync(join(dist, name), body);
  }
  return checkInternalLinks(dist, ORIGIN);
}

const links = (...hrefs) => hrefs.map((h) => `<a href="${h}">x</a>`).join("");

test("/privacy と /privacy/ ほか実在する内部リンクは通る", (t) => {
  const result = check(t, {
    "index.html": links(
      "/privacy",
      "/privacy/",
      "privacy#top",
      `${ORIGIN}/privacy?a=1`,
      "/favicon.svg",
      "/",
      "#faq",
      "mailto:a@example.invalid",
      "https://other.example/missing"
    ),
    "privacy/index.html": links("../", "/404"),
    "404.html": links("/"),
    "favicon.svg": "<svg/>",
  });
  assert.deepEqual(result, { count: 3, broken: [] });
});

test("誤記したリンクは参照元と欠落先を報告する", (t) => {
  const { broken } = check(t, {
    "index.html": links("/privcay", "/privcay/"),
    "privacy/index.html": "",
  });
  assert.deepEqual(broken, [
    {
      source: "index.html",
      href: "/privcay",
      expected: "privcay / privcay.html / privcay/index.html",
    },
    { source: "index.html", href: "/privcay/", expected: "privcay/index.html" },
  ]);
});

test("コメント・script・属性値の中のリンクは拾わない", () => {
  const html = `<!-- <a href="/c"> --><script>'<a href="/s">'</script><div title='<a href="/t">'></div><a data-href="/d" href=/ok>x</a>`;
  assert.deepEqual(findLinks(html).links, ["/ok"]);
});

test("相対リンクは base href を基準に解決する", (t) => {
  const { broken } = check(t, {
    "index.html": `<base href="/missing/">${links("privacy")}`,
    "privacy/index.html": "",
  });
  assert.deepEqual(
    broken.map((b) => b.href),
    ["privacy"]
  );
});

test("dist 外を指すパスと NUL を含むパスはリンク切れにする", (t) => {
  // "/..%2F<dist 名>-x" は dist の外 (兄弟) を指す。そこに実ファイルがあっても不可。
  const dist = mkdtempSync(join(tmpdir(), "links-"));
  const outside = `${dist}-outside`;
  t.after(() => {
    rmSync(dist, { recursive: true, force: true });
    rmSync(outside, { force: true });
  });
  writeFileSync(outside, "");
  const escaping = `/..%2F${basename(outside)}`;
  writeFileSync(join(dist, "index.html"), links(escaping, "/%00"));
  const { broken } = checkInternalLinks(dist, ORIGIN);
  assert.deepEqual(
    broken.map((b) => b.href),
    [escaping, "/%00"]
  );
});
