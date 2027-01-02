#!/usr/bin/env node
// check-internal-links.mjs の回帰検査 (#263)。

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { crc32, deflateSync } from "node:zlib";
import { checkInternalLinks, findLinks } from "./check-internal-links.mjs";
import { runViaBothPaths } from "./entrypoint-fixture.mjs";

test("実パスでもシンボリックリンク経由でも同じリンク切れを報告する (#288)", (t) => {
  const results = runViaBothPaths(
    t,
    "check-internal-links.mjs",
    '<a href="/privcay/">x</a>'
  );
  for (const { status, stderr } of results) {
    assert.equal(status, 1);
    assert.match(stderr, /\/privcay\//);
  }
});

const ORIGIN = "https://site.example";
const CSS = "body{margin:0}";

// スキップリンク・スタイルシート・robots.txt を持たない最小の fixture が多いので、
// 必須化の検査は既定で切る。
const lenient = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireContactLink: false,
  requireCanonical: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSkipLink: false,
  requireSitemap: false,
  requireStylesheet: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};
function check(t, files, options = lenient) {
  const dist = mkdtempSync(join(tmpdir(), "links-"));
  t.after(() => rmSync(dist, { recursive: true, force: true }));
  for (const [name, body] of Object.entries(files)) {
    mkdirSync(dirname(join(dist, name)), { recursive: true });
    writeFileSync(join(dist, name), body);
  }
  return checkInternalLinks(dist, ORIGIN, options);
}

const links = (...hrefs) => hrefs.map((h) => `<a href="${h}">x</a>`).join("");

test("/privacy と /privacy/ ほか実在する内部リンクは通る", (t) => {
  const result = check(t, {
    "index.html": `<i id="faq"></i>${links(
      "/privacy",
      "/privacy/",
      "privacy#top",
      `${ORIGIN}/privacy?a=1`,
      "/favicon.svg",
      "/",
      "#faq",
      "mailto:a@example.invalid",
      "https://other.example/missing"
    )}`,
    "privacy/index.html": links("../", "/404"),
    "404.html": links("/"),
    "favicon.svg": "<svg/>",
  });
  assert.deepEqual(result, { count: 3, broken: [] });
});

test("遷移先にある id とパーセントエンコードした id のフラグメントは通る (#360)", (t) => {
  const result = check(t, {
    "index.html": links(
      "/privacy#main",
      "/privacy#%E6%9C%AC",
      "/privacy/#本",
      `${ORIGIN}/privacy?a=1#main`,
      "/privacy#",
      "/privacy#TOP",
      "/privacy#%74%6F%70",
      "/privacy#message",
      "/favicon.svg#icon",
      "https://other.example/#missing"
    ),
    "privacy/index.html":
      '<main id="main"></main><h2 id="本"></h2><textarea id="message"><i></textarea>',
    "favicon.svg": "<svg/>",
  });
  assert.deepEqual(result, { count: 2, broken: [] });
});

test("遷移先にない id のフラグメントは参照元と欠落先を報告する (#360)", (t) => {
  const { broken } = check(t, {
    "index.html": `<i id="only-here"></i>${links(
      "/privacy#only-here",
      "/privacy#in-template",
      "#missing"
    )}`,
    "privacy/index.html": '<template><i id="in-template"></i></template>',
  });
  assert.deepEqual(broken, [
    {
      source: "index.html",
      href: "/privacy#only-here",
      expected: 'privacy/index.html の id="only-here"',
    },
    {
      source: "index.html",
      href: "/privacy#in-template",
      expected: 'privacy/index.html の id="in-template"',
    },
    {
      source: "index.html",
      href: "#missing",
      expected: 'index.html の id="missing"',
    },
  ]);
});

for (const [name, target] of [
  ["通常の要素", '<p id="extra">x</p>'],
  ["raw 要素", '<textarea id="extra"></textarea>'],
]) {
  test(`noscript の中にしかない id (${name}) は遷移先に数えない (#455)`, (t) => {
    const only = check(t, {
      "index.html": `${links("#extra")}<noscript>${target}</noscript>`,
    });
    assert.deepEqual(only.broken, [
      {
        source: "index.html",
        href: "#extra",
        expected: 'index.html の id="extra"',
      },
    ]);
    const outside = check(t, {
      "index.html": `${links("#extra")}<noscript></noscript>${target}`,
    });
    assert.deepEqual(outside.broken, []);
  });
}

test("noscript の中の main はスキップリンクの遷移先に数えない (#455)", (t) => {
  const main = '<main id="main"></main>';
  const options = { ...lenient, requireSkipLink: true };
  const page = (body) => ({ "index.html": `${skip("#main")}${body}` });
  const only = check(t, page(`<noscript>${main}</noscript>`), options);
  assert.deepEqual(only.broken, [
    { source: "index.html", expected: "<main> へのスキップリンク" },
    { source: "index.html", href: "#main", expected: 'id="main"' },
  ]);
  assert.deepEqual(check(t, page(main), options).broken, []);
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

const skip = (href) => `<a href="${href}" class="skip-link">x</a>`;

test("スキップリンクの遷移先 id があれば通る", (t) => {
  const page = `${skip("#main")}<main id="main"></main>`;
  const result = check(t, {
    "index.html": page,
    "privacy/index.html": page,
    "404.html": `${skip("#%E6%9C%AC")}<main id="本"></main>`,
  });
  assert.deepEqual(result, { count: 3, broken: [] });
});

test("main の id を改名すると参照元と欠落した id を報告する", (t) => {
  const page = `${skip("#main")}<!-- <i id="main"> --><main id="content" data-id="main"></main>`;
  const { broken } = check(t, {
    "index.html": page,
    "privacy/index.html": page,
  });
  assert.deepEqual(
    broken.sort((a, b) => a.source.localeCompare(b.source)),
    ["index.html", "privacy/index.html"].map((source) => ({
      source,
      href: "#main",
      expected: 'id="main"',
    }))
  );
});

// スキップリンクの必須化だけを本番 (main) と同じ既定値で検査する。
const skipRequired = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireContactLink: false,
  requireCanonical: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSitemap: false,
  requireStylesheet: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};
test("全ページに main へのスキップリンクがあれば通る", (t) => {
  const page = `${skip("#main")}<main id="main"></main>`;
  const result = check(
    t,
    { "index.html": page, "privacy/index.html": page, "404.html": page },
    skipRequired
  );
  assert.deepEqual(result, { count: 3, broken: [] });
});

test("スキップリンク要素を削除すると参照元を報告する", (t) => {
  const page = '<main id="main"></main>';
  const { broken } = check(
    t,
    { "index.html": page, "privacy/index.html": page, "404.html": page },
    skipRequired
  );
  assert.deepEqual(broken.map((b) => b.source).sort(), [
    "404.html",
    "index.html",
    "privacy/index.html",
  ]);
});

test("main 以外を指すスキップリンクだけでは通らない", (t) => {
  const page = `${skip("#nav")}<nav id="nav"></nav><main id="main"></main>`;
  const { broken } = check(t, { "index.html": page }, skipRequired);
  assert.deepEqual(broken, [
    { source: "index.html", expected: "<main> へのスキップリンク" },
  ]);
});

const downloadSkip = '<a href="#main" class="skip-link" download>x</a>';

for (const [name, rest, ok] of [
  ["だけでは失敗する", "", false],
  ["の他に通常のスキップリンクがあれば通る", skip("#main"), true],
]) {
  test(`download 付きのスキップリンク${name} (#468)`, (t) => {
    const page = `${downloadSkip}${rest}<main id="main"></main>`;
    assert.deepEqual(
      check(t, { "index.html": page }, skipRequired).broken,
      ok
        ? []
        : [{ source: "index.html", expected: "<main> へのスキップリンク" }]
    );
  });
}

const targetSkip = (target) =>
  `<a href="#main" class="skip-link" target="${target}">x</a>`;

const blankBase = '<base target="_blank">';

for (const [name, page, ok] of [
  ["指定なしのリンクは失敗する", `${blankBase}${skip("#main")}`, false],
  ["後ろに置いても失敗する", `${skip("#main")}${blankBase}`, false],
  ["明示した _self は通る", `${blankBase}${targetSkip("_self")}`, true],
  [
    "最初の target 付き base を使う",
    `<base href="/">${blankBase}<base target="_self">${skip("#main")}`,
    false,
  ],
  [
    "2 つ目の base の _blank は使わない",
    `<base target="_self">${blankBase}${skip("#main")}`,
    true,
  ],
  [
    "template の中は使わない",
    `<template>${blankBase}</template>${skip("#main")}`,
    true,
  ],
  [
    "noscript の中は使わない",
    `<noscript>${blankBase}</noscript>${skip("#main")}`,
    true,
  ],
]) {
  test(`base target のスキップリンク: ${name} (#489)`, (t) => {
    assert.deepEqual(
      check(t, { "index.html": `${page}<main id="main"></main>` }, skipRequired)
        .broken,
      ok
        ? []
        : [{ source: "index.html", expected: "<main> へのスキップリンク" }]
    );
  });
}

for (const [name, page, ok] of [
  ["_blank だけでは失敗する", targetSkip("_blank"), false],
  ["_BLANK だけでは失敗する", targetSkip("_BLANK"), false],
  [
    "_blank の他に指定なしのリンクがあれば通る",
    `${targetSkip("_blank")}${skip("#main")}`,
    true,
  ],
  ["_self なら通る", targetSkip("_self"), true],
  ["名前付き target だけでは失敗する", targetSkip("help"), false],
  [
    "名前付き base target を継承すると失敗する",
    `<base target="help">${skip("#main")}`,
    false,
  ],
  [
    "base の後ろに置いた名前付き target でも失敗する",
    `${skip("#main")}<base target="help">`,
    false,
  ],
  [
    "リンク自身の _self が名前付き base target に優先する",
    `<base target="help">${targetSkip("_self")}`,
    true,
  ],
  ["空の target は現在の文書に開く", targetSkip(""), true],
]) {
  test(`target のスキップリンク: ${name} (#482, #496)`, (t) => {
    assert.deepEqual(
      check(t, { "index.html": `${page}<main id="main"></main>` }, skipRequired)
        .broken,
      ok
        ? []
        : [{ source: "index.html", expected: "<main> へのスキップリンク" }]
    );
  });
}

const hiddenSkip = '<a href="#main" class="skip-link" hidden>x</a>';

test("hidden 付きのスキップリンクだけでは全ページが失敗する", (t) => {
  const page = `${hiddenSkip}<main id="main"></main>`;
  const { broken } = check(
    t,
    { "index.html": page, "privacy/index.html": page, "404.html": page },
    skipRequired
  );
  assert.deepEqual(broken.map((b) => b.source).sort(), [
    "404.html",
    "index.html",
    "privacy/index.html",
  ]);
});

test("hidden 付きの他に有効なスキップリンクがあれば通る", (t) => {
  const page = `${hiddenSkip}${skip("#main")}<main id="main"></main>`;
  const { broken } = check(t, { "index.html": page }, skipRequired);
  assert.deepEqual(broken, []);
});

test("hidden な祖先内のスキップリンクだけでは失敗する", (t) => {
  const main = '<main id="main"></main>';
  const { broken } = check(
    t,
    {
      "index.html": `<div hidden>${skip("#main")}</div>${main}`,
      // 同名要素の入れ子や void 要素、template 内の終了タグで抜けない。
      "privacy/index.html": `<div hidden><div><br></div>${skip("#main")}</div>${main}`,
      "404.html": `<div hidden><template></div></template>${skip("#main")}</div>${main}`,
    },
    skipRequired
  );
  const missing = "<main> へのスキップリンク";
  assert.deepEqual(
    broken.map(({ source, expected }) => `${source}: ${expected}`).sort(),
    [
      `404.html: ${missing}`,
      `index.html: ${missing}`,
      `privacy/index.html: ${missing}`,
    ]
  );
});

test("hidden な祖先の外にも有効なスキップリンクがあれば通る", (t) => {
  const main = '<main id="main"></main>';
  const { broken } = check(
    t,
    {
      "index.html": `<DIV hidden><div></div>${skip("#main")}</Div>${skip("#main")}${main}`,
      // void 要素と template 内の hidden は後続を隠さない。
      "404.html": `<input hidden><template><div hidden></template>${skip("#main")}${main}`,
    },
    skipRequired
  );
  assert.deepEqual(broken, []);
});

test("template 内のスキップリンクや main だけでは失敗する", (t) => {
  const main = '<main id="main"></main>';
  const { broken } = check(
    t,
    {
      "index.html": `<template><template></template>${skip("#main")}</template>${main}`,
      "404.html": `${skip("#main")}<template>${main}</template>`,
    },
    skipRequired
  );
  const missing = "<main> へのスキップリンク";
  assert.deepEqual(
    broken.map(({ source, expected }) => `${source}: ${expected}`).sort(),
    [`404.html: ${missing}`, '404.html: id="main"', `index.html: ${missing}`]
  );
});

test("template の外にも有効なスキップリンクがあれば通る", (t) => {
  const page = `<template>${skip("#main")}</template>${skip("#main")}<main id="main"></main>`;
  const { broken } = check(t, { "index.html": page }, skipRequired);
  assert.deepEqual(broken, []);
});

test("自身か祖先が hidden の main はスキップ先に数えない (#298)", (t) => {
  const { broken } = check(
    t,
    {
      "index.html": `${skip("#main")}<main id="main" hidden></main>`,
      "404.html": `${skip("#main")}<div hidden><main id="main"></main></div>`,
    },
    skipRequired
  );
  const missing = "<main> へのスキップリンク";
  assert.deepEqual(
    broken.map(({ source, expected }) => `${source}: ${expected}`).sort(),
    [`404.html: ${missing}`, `index.html: ${missing}`]
  );
});

test("hidden 要素の後にある表示中の main はスキップ先に数える", (t) => {
  const page = `${skip("#main")}<div hidden></div><template hidden></template><main id="main"></main>`;
  const { broken } = check(t, { "index.html": page }, skipRequired);
  assert.deepEqual(broken, []);
});

test("自身か祖先が inert のスキップリンクだけでは失敗する (#317)", (t) => {
  const main = '<main id="main"></main>';
  const { broken } = check(
    t,
    {
      "index.html": `<a href="#main" class="skip-link" inert>x</a>${main}`,
      "privacy/index.html": `<div inert><div><br></div>${skip("#main")}</div>${main}`,
      "404.html": `<div INERT><template></div></template>${skip("#main")}</div>${main}`,
    },
    skipRequired
  );
  const missing = "<main> へのスキップリンク";
  assert.deepEqual(
    broken.map(({ source, expected }) => `${source}: ${expected}`).sort(),
    [
      `404.html: ${missing}`,
      `index.html: ${missing}`,
      `privacy/index.html: ${missing}`,
    ]
  );
});

test("inert の外にも有効なスキップリンクがあれば通る", (t) => {
  const main = '<main id="main"></main>';
  const { broken } = check(
    t,
    {
      "index.html": `<a href="#main" class="skip-link" inert>x</a>${skip("#main")}${main}`,
      "privacy/index.html": `<div inert>${skip("#main")}</div>${skip("#main")}${main}`,
      // void 要素と template 内の inert は後続に及ばない。
      "404.html": `<input inert><template><div inert></template>${skip("#main")}${main}`,
    },
    skipRequired
  );
  assert.deepEqual(broken, []);
});

test("自身か祖先が inert の main はスキップ先に数えない (#330)", (t) => {
  const { broken } = check(
    t,
    {
      "index.html": `${skip("#main")}<main id="main" inert></main>`,
      "404.html": `${skip("#main")}<div inert><main id="main"></main></div>`,
    },
    skipRequired
  );
  const missing = "<main> へのスキップリンク";
  assert.deepEqual(
    broken.map(({ source, expected }) => `${source}: ${expected}`).sort(),
    [`404.html: ${missing}`, `index.html: ${missing}`]
  );
});

test("inert 要素の後にある属性のない main はスキップ先に数える (#330)", (t) => {
  const page = `${skip("#main")}<div inert></div><template inert></template><main id="main"></main>`;
  const { broken } = check(t, { "index.html": page }, skipRequired);
  assert.deepEqual(broken, []);
});

for (const [name, head, attrs, ok] of [
  ["base が別ページを指す", '<base href="/privacy/">', "", false],
  [
    "base が別オリジンを指す",
    '<base href="https://other.example/">',
    "",
    false,
  ],
  ["base が表示中のページを指す", '<base href="/">', "", true],
  [
    "template 内の base の後の base が別ページを指す",
    '<template><base href="/"></template><base href="/privacy/">',
    "",
    false,
  ],
  ["tabindex が負の", "", ' tabindex="-1"', false],
  ["tabindex が空白付きの負の", "", ' tabindex=" -2"', false],
  ["tabindex が 0 の", "", ' tabindex="0"', true],
  ["tabindex が -0 の", "", ' tabindex="-0"', true],
]) {
  test(`${name}スキップリンクは${ok ? "通る" : "失敗する"} (#350)`, (t) => {
    const page = `${head}<a href="#main" class="skip-link"${attrs}>x</a><main id="main"></main>`;
    const { broken } = check(
      t,
      { "index.html": page, "privacy/index.html": "" },
      skipRequired
    );
    assert.equal(
      broken.some(
        (b) =>
          b.source === "index.html" &&
          b.expected === "<main> へのスキップリンク"
      ),
      !ok
    );
  });
}

test("noscript 内の base href は基準 URL にしない (#522)", () => {
  const inNoscript = '<noscript><base href="/"></noscript>';
  assert.equal(
    findLinks(`${inNoscript}<base href="/privacy/">`).base,
    "/privacy/"
  );
  assert.equal(findLinks(inNoscript).base, undefined);
  assert.equal(
    findLinks('<noscript><noscript></noscript><base href="/privacy/">').base,
    "/privacy/"
  );
});

const skipLink = '<a href="#main" class="skip-link">x</a>';
for (const [name, body, ok] of [
  [
    "閉じた details の中の",
    `<details><summary>s</summary>${skipLink}</details>`,
    false,
  ],
  [
    "open 付き details の中の",
    `<details open><summary>s</summary>${skipLink}</details>`,
    true,
  ],
  [
    "閉じた details の summary の中の",
    `<details><summary>${skipLink}</summary></details>`,
    true,
  ],
  [
    "summary の前にある閉じた details の中の",
    `<details>${skipLink}<summary>s</summary></details>`,
    false,
  ],
  [
    "2 つ目の summary の中の",
    `<details><summary>s</summary><summary>${skipLink}</summary></details>`,
    false,
  ],
  [
    "閉じた details の summary の孫の div の中の",
    `<details><div><summary>${skipLink}</summary></div></details>`,
    false,
  ],
  [
    "svg の自己終了を含む閉じた details の外の",
    `<details><summary>s</summary><svg aria-hidden="true" /></details>${skipLink}`,
    true,
  ],
  [
    "空の template を含む閉じた details の外の",
    `<details><summary>s</summary><template></template></details>${skipLink}`,
    true,
  ],
  [
    "閉じた details の外の",
    `<details><summary>s</summary></details>${skipLink}`,
    true,
  ],
  [
    "open 付き details に入れ子の閉じた details の中の",
    `<details open><summary>s</summary><details><summary>t</summary>${skipLink}</details></details>`,
    false,
  ],
  ["noscript の中にしかない (#417)", `<noscript>${skipLink}</noscript>`, false],
  [
    "noscript の外にもある (#417)",
    `<noscript>${skipLink}</noscript>${skipLink}`,
    true,
  ],
]) {
  test(`${name}スキップリンクは${ok ? "通る" : "失敗する"} (#399)`, (t) => {
    const page = `${body}<main id="main"></main>`;
    const { broken } = check(
      t,
      { "index.html": page, "privacy/index.html": "" },
      skipRequired
    );
    assert.equal(
      broken.some(
        (b) =>
          b.source === "index.html" &&
          b.expected === "<main> へのスキップリンク"
      ),
      !ok
    );
  });
}

// 閉じた details の隠れた部分の問い合わせ・/privacy/ リンクは必須導線に数えない (#404)。
const closedMail = '<a href="mailto:app@keroway.com">x</a>';
const closedPrivacy = '<a href="/privacy/">x</a>';
for (const [name, body, ok] of [
  [
    "閉じた details の本文だけにある",
    `<details><summary>s</summary>${closedMail}${closedPrivacy}</details>`,
    false,
  ],
  [
    "open 付き details の本文にある",
    `<details open><summary>s</summary>${closedMail}${closedPrivacy}</details>`,
    true,
  ],
  [
    "閉じた details の summary にある",
    `<details><summary>${closedMail}${closedPrivacy}</summary></details>`,
    true,
  ],
  [
    "閉じた details の外にもある",
    `<details><summary>s</summary>${closedMail}${closedPrivacy}</details>${closedMail}${closedPrivacy}`,
    true,
  ],
]) {
  test(`${name}問い合わせと /privacy/ のリンクは${ok ? "通る" : "失敗する"} (#404)`, (t) => {
    const options = { ...contactRequired, requirePrivacyLink: true };
    const files = {
      "index.html": body,
      "404.html": "",
      "privacy/index.html": "",
    };
    const sources = check(t, files, options).broken.map(
      (b) => `${b.source}: ${b.expected}`
    );
    assert.equal(
      sources.includes("index.html: mailto:app@keroway.com の問い合わせリンク"),
      !ok
    );
    assert.equal(sources.includes("index.html: /privacy/ へのリンク"), !ok);
  });
}

for (const [name, head, ok] of [
  ["base がなければ", "", true],
  ["base が /404.html なら", '<base href="/404.html">', false],
  ["base がトップなら", '<base href="/">', false],
]) {
  test(`404 のスキップリンクは${name}深い URL で${ok ? "通る" : "失敗する"} (#393)`, (t) => {
    const page = `${head}${skip("#main")}<main id="main"></main>`;
    const { broken } = check(t, { "404.html": page }, skipRequired);
    assert.equal(
      broken.some(
        (b) =>
          b.source === "404.html" && b.expected === "<main> へのスキップリンク"
      ),
      !ok
    );
  });
}

test("コメント・script・属性値の中のリンクは拾わない", () => {
  const html = `<!-- <a href="/c"> --><script>'<a href="/s">'</script><div title='<a href="/t">'></div><a data-href="/d" href=/ok>x</a>`;
  assert.deepEqual(findLinks(html).links, ["/ok"]);
});

// SVG の中の自己終了要素には終了タグがないので、hidden・inert の追跡を後続に
// 残さない。終了タグを分けた形と同じ結果になる (#494)。
for (const attr of ["hidden", "inert"]) {
  const body = `<main id=m><h1>見出し</h1><a href=/privacy/>方針</a></main>`;
  for (const [name, svg] of [
    ["自己終了", `<svg><path ${attr} /></svg>`],
    ["終了タグ付き", `<svg><path ${attr}></path></svg>`],
    ["svg 自身が自己終了", `<svg ${attr} />`],
    ["math の自己終了", `<math><mspace ${attr} /></math>`],
  ]) {
    test(`${name}の ${attr} 要素の後にある見出しとリンクと id を数える (#494)`, () => {
      const found = findLinks(`${svg}${body}`);
      assert.equal(found.mainH1, true);
      assert.deepEqual([...found.mainIds], ["m"]);
      assert.deepEqual(found.usableLinks, ["/privacy/"]);
    });
  }

  test(`通常の親要素の ${attr} は自己終了の書き方でも後続を除外する (#494)`, () => {
    const found = findLinks(`<div ${attr}>${body}</div>`);
    // 見出しの検査は inert を見ず、hidden だけを除外する。
    if (attr === "hidden") assert.equal(found.mainH1, false);
    assert.deepEqual([...found.mainIds], []);
    assert.deepEqual(found.usableLinks, []);
    const slash = findLinks(`<div ${attr} />${body}`);
    assert.deepEqual(slash.usableLinks, []);
  });
}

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

const og = (content) => `<meta property="og:image" content="${content}">`;
const SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
// 1x1 の 8 ビットグレースケール。
const IHDR = chunk("IHDR", Buffer.from("00000001000000010800000000", "hex"));
const IDAT = chunk("IDAT", deflateSync(Buffer.alloc(2)));
const IEND = chunk("IEND", Buffer.alloc(0));
const PNG = Buffer.concat([SIGNATURE, IHDR, IDAT, IEND]);

const badCrc = Buffer.from(PNG);
badCrc[badCrc.length - 1] ^= 1;
for (const [name, image] of [
  ["署名だけ", SIGNATURE],
  ["IHDR まで", Buffer.concat([SIGNATURE, IHDR])],
  ["IDAT がない", Buffer.concat([SIGNATURE, IHDR, IEND])],
  ["IEND がない", Buffer.concat([SIGNATURE, IHDR, IDAT])],
  ["IHDR がない", Buffer.concat([SIGNATURE, IDAT, IEND])],
  ["途中で切れた", PNG.subarray(0, PNG.length - 14)],
  ["CRC が壊れた", badCrc],
  [
    "画素データが足りない",
    Buffer.concat([
      SIGNATURE,
      IHDR,
      chunk("IDAT", deflateSync(Buffer.alloc(1))),
      IEND,
    ]),
  ],
  [
    "画素データを展開できない",
    Buffer.concat([SIGNATURE, IHDR, chunk("IDAT", Buffer.from("x")), IEND]),
  ],
]) {
  test(`${name} PNG を指す og:image は失敗する (#351)`, (t) => {
    const ogImage = `${ORIGIN}/og-image.png`;
    const { broken } = check(t, {
      "index.html": og(ogImage),
      "og-image.png": image,
    });
    assert.deepEqual(broken, [
      { source: "index.html", ogImage, expected: "og-image.png の画像データ" },
    ]);
  });
}

// 2x2 の 8 ビットグレースケール。Adam7 は 1x1 + 1x1 + 2x1 の 3 パスで 7 バイト。
const interlaced = (method, bytes) =>
  Buffer.concat([
    SIGNATURE,
    chunk("IHDR", Buffer.from(`000000020000000208000000${method}`, "hex")),
    chunk("IDAT", deflateSync(Buffer.alloc(bytes))),
    IEND,
  ]);

for (const [name, image] of [
  ["画素データが1バイトしかないインターレース", interlaced("01", 1)],
  ["インターレース方式が未定義", interlaced("02", 1)],
  ["未定義の方式で非インターレースの長さ", interlaced("02", 6)],
  ["Adam7 のパスより短い", interlaced("01", 6)],
  ["Adam7 のパスより長い", interlaced("01", 8)],
]) {
  test(`${name} PNG を指す og:image は失敗する (#407)`, (t) => {
    const ogImage = `${ORIGIN}/og-image.png`;
    const { broken } = check(t, {
      "index.html": og(ogImage),
      "og-image.png": image,
    });
    assert.deepEqual(broken, [
      { source: "index.html", ogImage, expected: "og-image.png の画像データ" },
    ]);
  });
}

test("寸法ぶんの画素がある Adam7 インターレース PNG は通る (#407)", (t) => {
  const result = check(t, {
    "index.html": og(`${ORIGIN}/og-image.png`),
    "og-image.png": interlaced("01", 7),
  });
  assert.deepEqual(result, { count: 1, broken: [] });
});

test("実在する og:image と外部オリジンの og:image は通る", (t) => {
  const result = check(t, {
    "index.html": og(`${ORIGIN}/og-image.png`),
    "privacy/index.html": og("https://other.example/missing.png"),
    "og-image.png": PNG,
  });
  assert.deepEqual(result, { count: 2, broken: [] });
});

for (const ogImage of [
  "file:///og-image.png",
  "data:image/png;base64,AAAA",
  "ftp://other.example/og-image.png",
]) {
  test(`HTTP でも HTTPS でもない og:image は失敗する (#413): ${ogImage}`, (t) => {
    const { broken } = check(t, {
      "index.html": og(ogImage),
      "og-image.png": PNG,
    });
    assert.deepEqual(broken, [
      { source: "index.html", ogImage, expected: "HTTP または HTTPS の URL" },
    ]);
  });
}

for (const [name, target] of [
  ["実在する HTML", "privacy/index.html"],
  ["中身が HTML の .png", "fake.png"],
  ["空の .png", "empty.png"],
]) {
  test(`${name}を指す og:image は失敗する (#341)`, (t) => {
    const ogImage = `${ORIGIN}/${target}`;
    const { broken } = check(t, {
      "index.html": og(ogImage),
      "privacy/index.html": "<p>x</p>",
      "fake.png": "<!doctype html>",
      "empty.png": "",
    });
    assert.deepEqual(broken, [
      { source: "index.html", ogImage, expected: `${target} の画像データ` },
    ]);
  });
}

const ogSize = (axis, value) =>
  `<meta property="og:image:${axis}" content="${value}">`;

test("og:image の実寸と一致する width と height は通る (#362)", (t) => {
  const result = check(t, {
    "index.html": `${og(`${ORIGIN}/og-image.png`)}${ogSize("width", 1)}${ogSize("height", 1)}`,
    "og-image.png": PNG,
  });
  assert.deepEqual(result, { count: 1, broken: [] });
});

for (const axis of ["width", "height"]) {
  test(`og:image の実寸と異なる ${axis} は失敗する (#362)`, (t) => {
    const ogImage = `${ORIGIN}/og-image.png`;
    const { broken } = check(t, {
      "index.html": `${og(ogImage)}${ogSize(axis, 1200)}`,
      "og-image.png": PNG,
    });
    assert.deepEqual(broken, [
      {
        source: "index.html",
        ogImage,
        expected: `og:image:${axis}="1" (og-image.png の実寸。指定値は "1200")`,
      },
    ]);
  });
}

// 1x1 の a.png と 2x2 の b.png を順に指定する (#523)。
const twoOgImages = (between, secondWidth) => ({
  "index.html": `${og(`${ORIGIN}/a.png`)}${ogSize("width", 1)}${ogSize("height", 1)}${between}${og(`${ORIGIN}/b.png`)}${ogSize("width", secondWidth)}${ogSize("height", 2)}`,
  "a.png": PNG,
  "b.png": interlaced("01", 7),
});

test("複数の og:image は後続の width と height をそれぞれ照合する (#523)", (t) => {
  assert.deepEqual(check(t, twoOgImages("", 2)), { count: 1, broken: [] });
});

test("2 枚目の og:image の width だけが違えば 2 枚目だけが失敗する (#523)", (t) => {
  const { broken } = check(t, twoOgImages("", 1));
  assert.deepEqual(broken, [
    {
      source: "index.html",
      ogImage: `${ORIGIN}/b.png`,
      expected: 'og:image:width="2" (b.png の実寸。指定値は "1")',
    },
  ]);
});

test("noscript 内の og:image は外の width と height の対応先にしない (#523)", (t) => {
  const { broken } = check(t, {
    "index.html": `${og(`${ORIGIN}/a.png`)}<noscript>${og(`${ORIGIN}/b.png`)}</noscript>${ogSize("width", 1)}`,
    "a.png": PNG,
    "b.png": interlaced("01", 7),
  });
  assert.deepEqual(broken, []);
});

test("og:image より前の width は最初の画像と照合する (#523)", (t) => {
  const { broken } = check(t, {
    "index.html": `${ogSize("width", 2)}${og(`${ORIGIN}/a.png`)}`,
    "a.png": PNG,
  });
  assert.deepEqual(broken, [
    {
      source: "index.html",
      ogImage: `${ORIGIN}/a.png`,
      expected: 'og:image:width="1" (a.png の実寸。指定値は "2")',
    },
  ]);
});

test("og:image が欠落していれば参照元と欠落画像を報告する", (t) => {
  const ogImage = `${ORIGIN}/og-image.png`;
  const { broken } = check(t, { "index.html": og(ogImage) });
  assert.deepEqual(broken, [
    { source: "index.html", ogImage, expected: "og-image.png" },
  ]);
});

test("空の og:image と .html でしか解決できない og:image は失敗する", (t) => {
  const { broken } = check(t, {
    "index.html": `${og("")}${og("/card")}`,
    "card.html": "",
  });
  assert.deepEqual(
    broken.map((b) => b.expected),
    ["(解釈できない URL)", "card"]
  );
});

// 404 は任意の URL で表示されるので、ページ相対の og:image は届かない (#472)。
test("404 のページ相対の og:image は失敗する (#472)", (t) => {
  const { broken } = check(t, {
    "404.html": og("og-image.png"),
    "og-image.png": PNG,
  });
  assert.deepEqual(
    broken.map((b) => [b.source, b.ogImage]),
    [["404.html", "og-image.png"]]
  );
});

for (const ogImage of [`${ORIGIN}/og-image.png`, "/og-image.png"]) {
  test(`404 の og:image は深い URL でも解決できれば通る (#472): ${ogImage}`, (t) => {
    const result = check(t, {
      "404.html": `${og(ogImage)}${ogSize("width", 1)}`,
      "og-image.png": PNG,
    });
    assert.deepEqual(result, { count: 1, broken: [] });
  });
}

// og:image の必須化だけを本番と同じ既定値で検査する (#292)。
const ogRequired = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireContactLink: false,
  requireCanonical: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSkipLink: false,
  requireSitemap: false,
  requireStylesheet: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};

for (const [name, page] of [
  ["タグを削除した", ""],
  [
    "template 内にしかタグがない",
    `<template>${og(`${ORIGIN}/og-image.png`)}</template>`,
  ],
]) {
  test(`画像が残っていても${name}ページは名前を報告する`, (t) => {
    const pages = ["404.html", "index.html", "privacy/index.html"];
    const files = Object.fromEntries(pages.map((p) => [p, page]));
    const { broken } = check(t, { ...files, "og-image.png": PNG }, ogRequired);
    assert.deepEqual(
      broken.sort((a, b) => a.source.localeCompare(b.source)),
      pages.map((source) => ({ source, expected: "og:image の meta タグ" }))
    );
  });
}

const ogMeta = (property, content) =>
  `<meta property="og:${property}" content="${content}">`;
const ogTitle = ogMeta("title", "題名");
const ogDescription = ogMeta("description", "説明");
const ogText = `${ogTitle}${ogDescription}`;

// og:title と og:description だけを本番と同じ既定値で検査する (#375)。
const ogTextRequired = { ...lenient, requireOgText: true };
const missingOgText = (source, property) => ({
  source,
  expected: `空でない og:${property} の meta タグ`,
});

for (const [name, page, missing] of [
  ["両方あれば通る", ogText, []],
  [
    "値が参照の書き方を表す文字列なら通る (#476)",
    `${ogMeta("title", "&amp;#8203;")}${ogMeta("description", "&amp;nbsp;")}`,
    [],
  ],
  ["両方ないと失敗する", "", ["title", "description"]],
  ["og:title がないと失敗する", ogDescription, ["title"]],
  ["og:description がないと失敗する", ogTitle, ["description"]],
  [
    "値が空か空白だけだと失敗する",
    `${ogMeta("title", "")}${ogMeta("description", " &nbsp;")}`,
    ["title", "description"],
  ],
  [
    "content 属性がないと失敗する",
    `<meta property="og:title">${ogDescription}`,
    ["title"],
  ],
  [
    "template 内にしかないと失敗する",
    `<template>${ogText}</template>`,
    ["title", "description"],
  ],
  ["空の重複があると失敗する", `${ogText}${ogMeta("title", "")}`, ["title"]],
]) {
  for (const source of ["index.html", "privacy/index.html"]) {
    test(`${source} の共有用タイトルと説明は${name} (#375)`, (t) => {
      const files = {
        "index.html": ogText,
        "privacy/index.html": ogText,
        "404.html": "",
        [source]: page,
      };
      assert.deepEqual(
        check(t, files, ogTextRequired).broken,
        missing.map((property) => missingOgText(source, property))
      );
    });
  }
}

// meta name="description" だけを本番と同じ既定値で検査する (#408)。
const metaDescRequired = { ...lenient, requireMetaDescription: true };
const metaDesc = (content) => `<meta name="description" content="${content}">`;
const headOf = (html) => `<head>${html}</head>`;

for (const [name, page, fails] of [
  ["あれば通る", headOf(metaDesc("説明")), false],
  [
    "参照の書き方を表す文字列なら通る (#476)",
    headOf(metaDesc("&amp;#8203;")),
    false,
  ],
  ["なければ失敗する", headOf(""), true],
  ["空か空白だけだと失敗する", headOf(metaDesc(" &nbsp;")), true],
  ["content 属性がないと失敗する", headOf('<meta name="description">'), true],
  [
    "template 内にしかないと失敗する",
    headOf(`<template>${metaDesc("説明")}</template>`),
    true,
  ],
  [
    "空の重複があると失敗する",
    headOf(`${metaDesc("説明")}${metaDesc("")}`),
    true,
  ],
  [
    "body 内にしかないと失敗する",
    `${headOf("")}<body>${metaDesc("説明")}</body>`,
    true,
  ],
  [
    "noscript 内にしかないと失敗する",
    headOf(`<noscript>${metaDesc("説明")}</noscript>`),
    true,
  ],
  [
    "noscript の後にあれば通る",
    headOf(`<noscript><style></style></noscript>${metaDesc("説明")}`),
    false,
  ],
]) {
  for (const source of ["index.html", "privacy/index.html"]) {
    test(`${source} の meta description は${name} (#408)`, (t) => {
      const files = {
        "index.html": headOf(metaDesc("説明")),
        "privacy/index.html": headOf(metaDesc("説明")),
        "404.html": "",
        [source]: page,
      };
      assert.deepEqual(
        check(t, files, metaDescRequired).broken,
        fails
          ? [{ source, expected: '空でない name="description" の meta タグ' }]
          : []
      );
    });
  }
}

const icon = (rel, href) => `<link rel="${rel}" href="${href}">`;
const bothIcons = `${icon("icon", "/favicon.svg")}${icon("apple-touch-icon", "/apple-touch-icon.png")}`;

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>';
const iconFiles = { "favicon.svg": SVG, "apple-touch-icon.png": PNG };

test("実在するアイコンと外部オリジン・data: のアイコンは通る", (t) => {
  const result = check(t, {
    "index.html": bothIcons,
    "privacy/index.html": `${icon("icon", "https://other.example/x.png")}${icon("icon", "data:,")}`,
    ...iconFiles,
  });
  assert.deepEqual(result, { count: 2, broken: [] });
});

for (const [rel, name, present] of [
  ["icon", "favicon.svg", "apple-touch-icon.png"],
  ["apple-touch-icon", "apple-touch-icon.png", "favicon.svg"],
]) {
  test(`${name} だけが欠落していれば参照元と欠落先を報告する`, (t) => {
    const { broken } = check(t, {
      "index.html": bothIcons,
      [present]: iconFiles[present],
    });
    assert.deepEqual(broken, [
      { source: "index.html", rel, href: `/${name}`, expected: name },
    ]);
  });
}

// アイコンの必須化だけを検査する (#334)。
const iconRequired = { ...lenient, requireIcons: true };
const appleIcon = icon("apple-touch-icon", "/apple-touch-icon.png");
const favicon = icon("icon", "/favicon.svg");

for (const [name, page, missing] of [
  ["両方のタグを削除した", "", ["icon", "apple-touch-icon"]],
  ["icon のタグを削除した", appleIcon, ["icon"]],
  ["apple-touch-icon のタグを削除した", favicon, ["apple-touch-icon"]],
  [
    "template 内にしかタグがない",
    `<template>${bothIcons}</template>`,
    ["icon", "apple-touch-icon"],
  ],
  [
    "外部オリジンと data: の参照しかない",
    `${icon("icon", "data:,")}${icon("apple-touch-icon", "https://other.example/x.png")}`,
    ["icon", "apple-touch-icon"],
  ],
  [
    "icon が head の noscript 内にしかない",
    `<head><noscript>${favicon}</noscript>${appleIcon}</head>`,
    ["icon"],
  ],
  [
    "apple-touch-icon が head の noscript 内にしかない",
    `<head>${favicon}<noscript>${appleIcon}</noscript></head>`,
    ["apple-touch-icon"],
  ],
  [
    "両方のタグが head の noscript 内にしかない",
    `<head><noscript>${bothIcons}</noscript></head>`,
    ["icon", "apple-touch-icon"],
  ],
]) {
  test(`画像が残っていても${name}ページは失敗する (#334)`, (t) => {
    const { broken } = check(
      t,
      { ...iconFiles, "index.html": page },
      iconRequired
    );
    assert.deepEqual(
      broken,
      missing.map((rel) => ({
        source: "index.html",
        expected: `同一オリジンの rel="${rel}" の link`,
      }))
    );
  });
}

for (const [rel, name, format, body] of [
  ["icon", "favicon.svg", "SVG", "<!DOCTYPE html><html></html>"],
  ["icon", "favicon.svg", "SVG", PNG],
  ["apple-touch-icon", "apple-touch-icon.png", "PNG", "<!DOCTYPE html>"],
  ["apple-touch-icon", "apple-touch-icon.png", "PNG", SVG],
]) {
  test(`${name} の中身が ${format} でなければ失敗する (#357)`, (t) => {
    const files = { ...iconFiles, [name]: body, "index.html": bothIcons };
    assert.deepEqual(check(t, files).broken, [
      {
        source: "index.html",
        rel,
        href: `/${name}`,
        badContent: true,
        expected: `${name} の ${format} データ`,
      },
    ]);
  });
}

// 180x180 の 8 ビットグレースケール。
const PNG_180 = Buffer.concat([
  SIGNATURE,
  chunk("IHDR", Buffer.from("000000b4000000b40800000000", "hex")),
  chunk("IDAT", deflateSync(Buffer.alloc(180 * 181))),
  IEND,
]);
const sizedIcon = (sizes) =>
  `<link rel="apple-touch-icon" sizes="${sizes}" href="/apple-touch-icon.png">`;

test("実寸と一致する sizes の Apple Touch Icon は通る (#366)", (t) => {
  const files = { "apple-touch-icon.png": PNG_180 };
  for (const sizes of ["180x180", "180X180", "16x16 180x180"]) {
    const page = { ...files, "index.html": sizedIcon(sizes) };
    assert.deepEqual(check(t, page).broken, []);
  }
});

test("実寸と異なる sizes の Apple Touch Icon は失敗する (#366)", (t) => {
  const files = { ...iconFiles, "index.html": sizedIcon("180x180") };
  assert.deepEqual(check(t, files).broken, [
    {
      source: "index.html",
      rel: "apple-touch-icon",
      href: "/apple-touch-icon.png",
      badContent: true,
      expected: 'sizes="1x1" (apple-touch-icon.png の実寸。指定値は "180x180")',
    },
  ]);
});

test("両方のアイコンがあれば通る (#334)", (t) => {
  const files = { ...iconFiles, "index.html": bothIcons };
  assert.deepEqual(check(t, files, iconRequired), { count: 1, broken: [] });
});

test("noscript の外にも両方のアイコンがあれば通る (#466)", (t) => {
  const page = `<head><noscript>${bothIcons}</noscript>${bothIcons}</head>`;
  const files = { ...iconFiles, "index.html": page };
  assert.deepEqual(check(t, files, iconRequired), { count: 1, broken: [] });
});

test("共有 CSS が欠落していれば参照する全ページと欠落先を報告する", (t) => {
  const href = "/_astro/BaseLayout.abc.css";
  const page = `<link rel="stylesheet" href="${href}">`;
  const pages = ["404.html", "index.html", "privacy/index.html"];
  const files = Object.fromEntries(pages.map((p) => [p, page]));
  assert.deepEqual(check(t, { ...files, "_astro/BaseLayout.abc.css": CSS }), {
    count: 3,
    broken: [],
  });
  const { broken } = check(t, files);
  assert.deepEqual(
    broken.sort((a, b) => a.source.localeCompare(b.source)),
    pages.map((source) => ({
      source,
      rel: "stylesheet",
      href,
      expected: "_astro/BaseLayout.abc.css",
    }))
  );
});

for (const [name, css] of [
  ["0 バイト", ""],
  ["空白とコメントだけ", "﻿ \n/* a { } */\n"],
  ["閉じていないコメントだけ", "/* a { }"],
]) {
  test(`共有 CSS が${name}なら参照する全ページが失敗する (#371)`, (t) => {
    const href = "/_astro/BaseLayout.abc.css?v=1";
    const page = `<link rel="stylesheet" href="${href}">`;
    const pages = ["404.html", "index.html", "privacy/index.html"];
    const files = Object.fromEntries(pages.map((p) => [p, page]));
    const { broken } = check(t, { ...files, "_astro/BaseLayout.abc.css": css });
    assert.deepEqual(
      broken.sort((a, b) => a.source.localeCompare(b.source)),
      pages.map((source) => ({
        source,
        rel: "stylesheet",
        href,
        badContent: true,
        expected: "CSS の内容",
      }))
    );
  });
}

// スタイルシートの必須化だけを本番と同じ既定値で検査する (#282)。
const stylesheetRequired = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireContactLink: false,
  requireCanonical: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSkipLink: false,
  requireSitemap: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};
const pageNames = ["404.html", "index.html", "privacy/index.html"];

for (const [name, page] of [
  ["link を削除した", ""],
  [
    "外部オリジンと data: の link しかない",
    '<link rel="stylesheet" href="https://other.example/a.css"><link rel="stylesheet" href="data:text/css,">',
  ],
]) {
  test(`CSS が残っていても ${name}全ページは失敗する`, (t) => {
    const files = Object.fromEntries(pageNames.map((p) => [p, page]));
    const { broken } = check(
      t,
      { ...files, "_astro/BaseLayout.abc.css": CSS },
      stylesheetRequired
    );
    assert.deepEqual(
      broken.sort((a, b) => a.source.localeCompare(b.source)),
      pageNames.map((source) => ({
        source,
        expected: "同一オリジンのスタイルシート",
      }))
    );
  });
}

test("link があり CSS だけがなければ参照切れだけを報告する", (t) => {
  const href = "/_astro/BaseLayout.abc.css";
  const { broken } = check(
    t,
    { "index.html": `<link rel="stylesheet" href="${href}">` },
    stylesheetRequired
  );
  assert.deepEqual(broken, [
    {
      source: "index.html",
      rel: "stylesheet",
      href,
      expected: "_astro/BaseLayout.abc.css",
    },
  ]);
});

test("template 内の link だけでは失敗し、template の後の link は数える", (t) => {
  const link = '<link rel="stylesheet" href="/a.css">';
  const inert = `<template><template></template>${link}</template>`;
  const { broken } = check(
    t,
    {
      "404.html": inert,
      "index.html": `${inert}${link}`,
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(broken, [
    { source: "404.html", expected: "同一オリジンのスタイルシート" },
  ]);
});

test("noscript 内の stylesheet だけでは失敗し、外にもあれば通る (#417)", (t) => {
  const link = '<link rel="stylesheet" href="/a.css">';
  const wrapped = `<noscript>${link}</noscript>`;
  const { broken } = check(
    t,
    {
      "404.html": wrapped,
      "index.html": `${wrapped}${link}`,
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(broken, [
    { source: "404.html", expected: "同一オリジンのスタイルシート" },
  ]);
});

test("rel のトークン順によらず stylesheet を認識する", (t) => {
  const result = check(
    t,
    {
      "404.html": '<link rel="icon stylesheet" href="/a.css">',
      "index.html": '<link rel="stylesheet icon" href="/a.css">',
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(result, { count: 2, broken: [] });
});

test("disabled の stylesheet しかないページは失敗し、有効な併設があれば通る (#316)", (t) => {
  const disabled = '<link rel="stylesheet" href="/a.css" DISABLED>';
  const { broken } = check(
    t,
    {
      "404.html": disabled,
      "index.html": `${disabled}<link rel="stylesheet" href="/a.css">`,
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(broken, [
    { source: "404.html", expected: "同一オリジンのスタイルシート" },
  ]);
});

test("代替 stylesheet しかないページは失敗し、通常の併設があれば通る (#361)", (t) => {
  const alternate =
    '<link rel="Alternate StyleSheet" title="Optional" href="/a.css">';
  const { broken } = check(
    t,
    {
      "404.html": alternate,
      "index.html": `${alternate}<link rel="stylesheet" href="/a.css">`,
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(broken, [
    { source: "404.html", expected: "同一オリジンのスタイルシート" },
  ]);
});

test("実在する画像を指す stylesheet しかないページは失敗する (#323)", (t) => {
  const { broken } = check(
    t,
    {
      "404.html": '<link rel="stylesheet" href="/og-image.png">',
      "index.html": '<link rel="stylesheet" href="/a.css?v=1">',
      "og-image.png": "",
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(broken, [
    { source: "404.html", expected: "同一オリジンのスタイルシート" },
  ]);
});

const cssWithMedia = (media) =>
  `<link rel="stylesheet" href="/a.css" media="${media}">`;

test("印刷専用の stylesheet しかないページは失敗する", (t) => {
  const medias = ["print", " Only Print ", "print and (color), not screen"];
  const files = Object.fromEntries(
    medias.map((media, i) => [`${i}.html`, cssWithMedia(media)])
  );
  const { broken } = check(t, { ...files, "a.css": CSS }, stylesheetRequired);
  assert.deepEqual(broken.map(({ source }) => source).sort(), [
    "0.html",
    "1.html",
    "2.html",
  ]);
});

test("media が not all の stylesheet しかないページは失敗する", (t) => {
  const medias = ["not all", " NOT ALL ", "not all, print"];
  const files = Object.fromEntries(
    medias.map((media, i) => [`${i}.html`, cssWithMedia(media)])
  );
  const { broken } = check(t, { ...files, "a.css": CSS }, stylesheetRequired);
  assert.deepEqual(broken.map(({ source }) => source).sort(), [
    "0.html",
    "1.html",
    "2.html",
  ]);
});

test("画面に適用できる候補があれば not all を併設しても通る", (t) => {
  const result = check(
    t,
    {
      "404.html": `<link rel="stylesheet" href="/a.css">${cssWithMedia("not all")}`,
      "index.html": cssWithMedia("not all, screen"),
      "privacy/index.html": cssWithMedia("not all and (color)"),
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(result, { count: 3, broken: [] });
});

test("画面用の stylesheet があれば印刷用を併設しても通る", (t) => {
  const result = check(
    t,
    {
      "404.html": `<link rel="stylesheet" href="/a.css">${cssWithMedia("print")}`,
      "index.html": cssWithMedia("print, screen"),
      "privacy/index.html": cssWithMedia("not print"),
      "a.css": CSS,
    },
    stylesheetRequired
  );
  assert.deepEqual(result, { count: 3, broken: [] });
});

const robots = `User-agent: *\nAllow: /\n\nSitemap: ${ORIGIN}/sitemap-index.xml\n`;
const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";
const sitemapIndex = `<sitemapindex xmlns="${SITEMAP_NS}"><sitemap><loc>${ORIGIN}/sitemap-0.xml</loc></sitemap></sitemapindex>`;
// ほとんどの fixture が index.html だけを持つので、掲載先はトップにする。
const urlsetOf = (...locs) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="${SITEMAP_NS}">${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`;
const urlset = urlsetOf(`${ORIGIN}/`);

for (const [label, file, expected] of [
  ["sitemap index", "sitemap-index.xml", "XML の urlset か sitemapindex"],
  ["URL 一覧", "sitemap-0.xml", "XML の urlset"],
]) {
  test(`${label} の名前空間だけが違えば報告する (#324)`, (t) => {
    const files = {
      "index.html": "",
      "robots.txt": robots,
      "sitemap-index.xml": sitemapIndex,
      "sitemap-0.xml": urlset,
    };
    files[file] = files[file].replace("/sitemap/0.9", "/sitemap/0.8");
    assert.deepEqual(check(t, files).broken, [{ source: file, expected }]);
  });
}

for (const [label, file, expected] of [
  ["sitemap index", "sitemap-index.xml", "XML の urlset か sitemapindex"],
  ["URL 一覧", "sitemap-0.xml", "XML の urlset"],
]) {
  test(`${label} の xmlns 属性が重複していれば報告する (#388)`, (t) => {
    const files = {
      "index.html": "",
      "robots.txt": robots,
      "sitemap-index.xml": sitemapIndex,
      "sitemap-0.xml": urlset,
    };
    const xmlns = `xmlns="${SITEMAP_NS}"`;
    files[file] = files[file].replace(xmlns, `${xmlns} ${xmlns}`);
    assert.deepEqual(check(t, files).broken, [{ source: file, expected }]);
  });
}

test("名前空間を上書きした url の掲載先は数えない (#324)", (t) => {
  const files = {
    "index.html": "",
    "robots.txt": robots,
    "sitemap-index.xml": sitemapIndex,
    "sitemap-0.xml": urlset.replace("<url>", `<url xmlns="urn:other">`),
  };
  const { broken } = check(t, files, { ...lenient, requireSitemap: true });
  assert.deepEqual(broken, [
    { source: "robots.txt", expected: "サイトマップの /" },
    { source: "robots.txt", expected: "サイトマップの /privacy/" },
  ]);
});

test("サイトマップが揃っていて外部オリジンの宣言があっても通る", (t) => {
  const result = check(t, {
    "index.html": "",
    "robots.txt": `${robots}Sitemap: https://other.example/missing.xml\n`,
    "sitemap-index.xml": sitemapIndex,
    "sitemap-0.xml": urlset,
  });
  assert.deepEqual(result, { count: 1, broken: [] });
});

test("robots.txt が案内する sitemap index が欠落していれば報告する", (t) => {
  const { broken } = check(t, {
    "index.html": "",
    "robots.txt": robots,
    "sitemap-0.xml": urlset,
  });
  assert.deepEqual(broken, [
    {
      source: "robots.txt",
      sitemap: `${ORIGIN}/sitemap-index.xml`,
      expected: "sitemap-index.xml",
    },
  ]);
});

test("sitemap index が参照する XML が欠落していれば報告する", (t) => {
  const { broken } = check(t, {
    "index.html": "",
    "robots.txt": robots,
    "sitemap-index.xml": sitemapIndex,
  });
  assert.deepEqual(broken, [
    {
      source: "sitemap-index.xml",
      sitemap: `${ORIGIN}/sitemap-0.xml`,
      expected: "sitemap-0.xml",
    },
  ]);
});

for (const loc of ["sitemap-0.xml", "/sitemap-0.xml"]) {
  test(`sitemap index の相対 URL "${loc}" は実在しても報告する (#383)`, (t) => {
    const { broken } = check(t, {
      "index.html": "",
      "robots.txt": robots,
      "sitemap-index.xml": sitemapIndex.replace(`${ORIGIN}/sitemap-0.xml`, loc),
      "sitemap-0.xml": urlset,
    });
    assert.deepEqual(broken, [
      {
        source: "sitemap-index.xml",
        sitemap: loc,
        expected: "(解釈できない URL)",
      },
    ]);
  });
}

const missingDecl = {
  source: "robots.txt",
  expected: "同一オリジンの Sitemap 行",
};
// 本番 (main) と同じく Sitemap 行を必須にする。
const sitemapRequired = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireContactLink: false,
  requireCanonical: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSkipLink: false,
  requireStylesheet: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};

const canonical = (url) => `<link rel="canonical" href="${url}">`;
const ogUrl = (url) => `<meta property="og:url" content="${url}">`;
const selfUrl = (url) => `${canonical(url)}${ogUrl(url)}`;

// canonical と og:url だけを本番と同じ既定値で検査する (#305)。
const canonicalRequired = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireContactLink: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSkipLink: false,
  requireSitemap: false,
  requireStylesheet: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};
const top = `${ORIGIN}/`;
const privacy = `${ORIGIN}/privacy/`;
const canonicalMissing = `privacy/index.html: ${privacy} を指す canonical の link タグ`;
const ogUrlMissing = `privacy/index.html: ${privacy} を指す og:url の meta タグ`;

for (const [name, page, expected] of [
  ["両方がトップを指す", selfUrl(top), [canonicalMissing, ogUrlMissing]],
  ["両方のタグがない", "", [canonicalMissing, ogUrlMissing]],
  [
    "template 内にしかタグがない",
    `<template>${selfUrl(privacy)}</template>`,
    [canonicalMissing, ogUrlMissing],
  ],
  ["canonical だけがない", ogUrl(privacy), [canonicalMissing]],
  ["og:url だけがない", canonical(privacy), [ogUrlMissing]],
  [
    "誤った canonical が重複する",
    `${selfUrl(privacy)}${canonical(top)}`,
    [canonicalMissing],
  ],
]) {
  test(`プライバシーポリシーの${name}成果物は失敗する (#305)`, (t) => {
    const { broken } = check(
      t,
      { "index.html": selfUrl(top), "privacy/index.html": page },
      canonicalRequired
    );
    assert.deepEqual(
      broken.map((b) => `${b.source}: ${b.expected}`),
      expected
    );
  });
}

test("トップの canonical と og:url が別ページを指すと失敗する (#305)", (t) => {
  const { broken } = check(
    t,
    { "index.html": selfUrl(privacy), "privacy/index.html": selfUrl(privacy) },
    canonicalRequired
  );
  assert.deepEqual(
    broken.map((b) => b.source),
    ["index.html", "index.html"]
  );
});

const langSection = (lang, body = "<p>本文</p>") =>
  `<section lang="${lang}"><h2>見出し</h2>${body}</section>`;

// 番号付きの項目 1〜7。overrides で項目ごとの HTML を差し替える (#356)。
const policyItem = (n) => `<h3>${n}. 項目</h3><p>本文</p>`;
const policyItems = (overrides = {}) =>
  [1, 2, 3, 4, 5, 6, 7].map((n) => overrides[n] ?? policyItem(n)).join("");

const policyDate =
  '<p>最終更新: <time datetime="2026-06-07">2026-06-07</time></p>';

const viewport = (content) => `<meta name="viewport" content="${content}">`;
const deviceViewport = viewport("width=device-width, initial-scale=1");

// フッターのナビ。current に挙げた href のリンクだけに aria-current を付ける。
const siteNav = (...current) =>
  `<nav class="site-nav">${["/", "/privacy/"]
    .map(
      (href) =>
        `<a href="${href}"${current.includes(href) ? ' aria-current="page"' : ""}>x</a>`
    )
    .join("")}</nav>`;

// フッターの aria-current だけを本番と同じ既定値で検査する (#566)。
const ariaRequired = { ...lenient, requireAriaCurrent: true };
const wrongCurrent = (source) => ({
  source,
  expected: 'site-nav の自ページへのリンク 1 件だけに aria-current="page"',
});
const currentFiles = (overrides = {}) => ({
  "index.html": siteNav("/"),
  "privacy/index.html": siteNav("/privacy/"),
  "404.html": siteNav(),
  ...overrides,
});

test("aria-current が自ページだけを指し 404 にないと通る (#566)", (t) => {
  assert.deepEqual(check(t, currentFiles(), ariaRequired).broken, []);
});

for (const [source, self, other] of [
  ["index.html", "/", "/privacy/"],
  ["privacy/index.html", "/privacy/", "/"],
]) {
  for (const [name, page] of [
    ["逆転した", siteNav(other)],
    ["重複した", siteNav(self, other)],
    ["欠落した", siteNav()],
    ["site-nav の外にしかない", `<a href="${self}" aria-current="page">x</a>`],
    ["hidden の nav にしかない", `<div hidden>${siteNav(self)}</div>`],
    [
      "href のない要素に付いた",
      '<nav class="site-nav"><a aria-current="page">x</a></nav>',
    ],
  ]) {
    test(`${source} の aria-current が${name}と失敗する (#566)`, (t) => {
      const files = currentFiles({ [source]: page });
      assert.deepEqual(check(t, files, ariaRequired).broken, [
        wrongCurrent(source),
      ]);
    });
  }
}

for (const [source, self] of [
  ["index.html", "/"],
  ["privacy/index.html", "/privacy/"],
]) {
  for (const [name, page] of [
    ["inert の nav", siteNav(self).replace("<nav", "<nav inert")],
    ["inert の祖先", `<div inert>${siteNav(self)}</div>`],
    [
      "inert のリンク",
      siteNav(self).replace(`<a href="${self}"`, `<a inert href="${self}"`),
    ],
    [
      "閉じた details",
      `<details><summary>x</summary>${siteNav(self)}</details>`,
    ],
  ]) {
    test(`${source} の aria-current が${name}にしかないと失敗する (#570)`, (t) => {
      const files = currentFiles({ [source]: page });
      assert.deepEqual(check(t, files, ariaRequired).broken, [
        wrongCurrent(source),
      ]);
    });
  }

  test(`${source} の aria-current のリンクが download 付きだと失敗する (#573)`, (t) => {
    const page = siteNav(self).replace(
      `<a href="${self}"`,
      `<a download href="${self}"`
    );
    const files = currentFiles({ [source]: page });
    assert.deepEqual(check(t, files, ariaRequired).broken, [
      wrongCurrent(source),
    ]);
  });

  test(`${source} の aria-current が download 付きリンクと重複すると失敗する (#573)`, (t) => {
    const page = siteNav(self).replace(
      "</nav>",
      `<a download href="${self}" aria-current="page">x</a></nav>`
    );
    const files = currentFiles({ [source]: page });
    assert.deepEqual(check(t, files, ariaRequired).broken, [
      wrongCurrent(source),
    ]);
  });

  test(`${source} の aria-current が開いた details にあれば通る (#570)`, (t) => {
    const page = `<details open><summary>x</summary>${siteNav(self)}</details>`;
    const files = currentFiles({ [source]: page });
    assert.deepEqual(check(t, files, ariaRequired).broken, []);
  });
}

test("404 に aria-current があると失敗する (#566)", (t) => {
  const files = currentFiles({ "404.html": siteNav("/") });
  assert.deepEqual(check(t, files, ariaRequired).broken, [
    {
      source: "404.html",
      expected: 'site-nav に aria-current="page" がないこと',
    },
  ]);
});

test("404 の download 付きリンクに aria-current があると失敗する (#573)", (t) => {
  const page = siteNav("/").replace('<a href="/"', '<a download href="/"');
  const files = currentFiles({ "404.html": page });
  assert.deepEqual(check(t, files, ariaRequired).broken, [
    {
      source: "404.html",
      expected: 'site-nav に aria-current="page" がないこと',
    },
  ]);
});

test("本番の既定値で揃った成果物は通る", (t) => {
  const page = `<html lang="ja">${og("https://other.example/a.png")}<link rel="stylesheet" href="/a.css">${skip("#main")}<main id="main"></main>${bothIcons}${deviceViewport}`;
  const titled = page.replace(
    `<main id="main"></main>`,
    `<main id="main"><h1>見出し</h1></main>`
  );
  const files = {
    ...iconFiles,
    "a.css": CSS,
    "404.html": `${page.replace(`<main id="main"></main>`, `<main id="main"><h1>見出し</h1><p>本文</p></main>`)}<meta name="robots" content="noindex">${links("/", "/privacy")}`,
    "index.html": `${titled}${headOf(`${ogText}${metaDesc("説明")}`)}${selfUrl(`${ORIGIN}/`)}${links("mailto:app@keroway.com", "/privacy")}${siteNav("/")}`,
    "privacy/index.html": `${titled}${headOf(`${ogText}${metaDesc("説明")}`)}${selfUrl(`${ORIGIN}/privacy/`)}${policyDate}${langSection("ja", `${policyItems()}${mail}`)}${langSection("en", `${policyItems()}${mail}`)}${links("/")}${siteNav("/privacy/")}`,
    "robots.txt": robots,
    "sitemap-index.xml": sitemapIndex,
    "sitemap-0.xml": urlsetOf(`${ORIGIN}/`, `${ORIGIN}/privacy/`),
  };
  assert.deepEqual(check(t, files, {}), { count: 3, broken: [] });

  // 日英の section が揃っていても、ルートの ja を en にすると失敗する (#367)。
  for (const name of ["index.html", "privacy/index.html", "404.html"]) {
    const english = files[name].replace('<html lang="ja">', '<html lang="en">');
    assert.deepEqual(check(t, { ...files, [name]: english }, {}), {
      count: 3,
      broken: [{ source: name, expected: '<html lang="ja">' }],
    });
  }

  // 404.html だけが消えた成果物は、ファイル名を挙げて失敗する (#304)。
  const { "404.html": _, ...without404 } = files;
  assert.deepEqual(check(t, without404, {}), {
    count: 2,
    broken: [{ source: "404.html", expected: "404.html ファイル" }],
  });
});

// noscript の中だけの指定は、削除した場合と同じ不足になる (#469)。
const inNoscript = (html) => `<head><noscript>${html}</noscript></head>`;

test("noscript 内だけの 404 の noindex は欠落にする (#469)", (t) => {
  const run = (notFound) =>
    check(t, { "404.html": notFound }, robotsRequired).broken;
  const noindex = robotsMeta("noindex");
  assert.deepEqual(run(inNoscript(noindex)), run(""));
  assert.equal(run(inNoscript(noindex)).length, 1);
  assert.deepEqual(run(`${inNoscript(noindex)}${noindex}`), []);
});

test("掲載必須ページは noscript 内の noindex も失敗にする (#469)", (t) => {
  const files = { "index.html": inNoscript(robotsMeta("noindex")) };
  assert.deepEqual(check(t, files, robotsRequired).broken, [
    { source: "index.html", expected: "noindex のない robots meta タグ" },
  ]);
});

for (const [name, tags, options, count] of [
  ["canonical", canonical(`${ORIGIN}/`), canonicalRequired, 1],
  ["og:url", ogUrl(`${ORIGIN}/`), canonicalRequired, 1],
  ["og:title と og:description", ogText, ogTextRequired, 2],
  ["og:image", og("https://other.example/a.png"), ogRequired, 1],
]) {
  test(`noscript 内だけの ${name} は欠落にする (#469)`, (t) => {
    const base = `${selfUrl(`${ORIGIN}/`)}${ogText}${og("https://other.example/a.png")}`;
    const rest = base.replace(tags, "");
    const run = (page) => check(t, { "index.html": page }, options).broken;
    assert.deepEqual(run(`${rest}${inNoscript(tags)}`), run(rest));
    assert.equal(run(rest).length, count);
    assert.deepEqual(run(`${rest}${inNoscript(tags)}${tags}`), []);
  });
}

// viewport の meta タグだけを本番と同じ既定値で検査する (#387)。
const viewportRequired = { ...lenient, requireViewport: true };
for (const [name, html, ok] of [
  ["現行の指定", deviceViewport, true],
  ["指定の削除", "", false],
  ["端末幅の指定がない", viewport("initial-scale=1"), false],
  ["固定幅", viewport("width=1024"), false],
  ["template 内だけの指定", `<template>${deviceViewport}</template>`, false],
  [
    "noscript 内だけの指定 (#456)",
    `<head><noscript>${deviceViewport}</noscript></head>`,
    false,
  ],
  [
    "noscript の外にも指定がある (#456)",
    `<head><noscript>${deviceViewport}</noscript>${deviceViewport}</head>`,
    true,
  ],
  ["固定幅との重複", `${deviceViewport}${viewport("width=1024")}`, false],
  [
    "拡大の無効化と倍率 1 の併記",
    viewport(
      "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no"
    ),
    false,
  ],
  ["user-scalable=no", viewport("width=device-width, user-scalable=no"), false],
  ["user-scalable=0", viewport("width=device-width, user-scalable=0"), false],
  ["maximum-scale=1", viewport("width=device-width, maximum-scale=1"), false],
  ["maximum-scale=2", viewport("width=device-width, maximum-scale=2"), false],
  [
    "数値でない maximum-scale",
    viewport("width=device-width, maximum-scale=yes"),
    false,
  ],
  [
    "制限の重複",
    `${deviceViewport}${viewport("width=device-width, user-scalable=no")}`,
    false,
  ],
  [
    "user-scalable=yes",
    viewport("width=device-width, user-scalable=yes"),
    true,
  ],
  ["maximum-scale=5", viewport("width=device-width, maximum-scale=5"), true],
]) {
  test(`viewport: ${name} (#387)`, (t) => {
    const pages = ["404.html", "index.html", "privacy/index.html"];
    const files = Object.fromEntries(pages.map((page) => [page, html]));
    const { broken } = check(t, files, viewportRequired);
    assert.deepEqual(
      broken.map(({ source }) => source).sort(),
      ok ? [] : pages
    );
  });
}

// robots の meta タグだけを本番と同じ既定値で検査する (#299)。
const robotsRequired = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireContactLink: false,
  requireCanonical: false,
  requireNotFoundPage: false,
  requireSkipLink: false,
  requireSitemap: false,
  requireStylesheet: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};
const robotsMeta = (content) => `<meta name="robots" content="${content}">`;

test("404 だけが noindex なら通る (#299)", (t) => {
  const result = check(
    t,
    {
      "index.html": robotsMeta("index, follow"),
      "privacy/index.html": `<template>${robotsMeta("noindex")}</template>`,
      "404.html": robotsMeta("noindex"),
    },
    robotsRequired
  );
  assert.deepEqual(result, { count: 3, broken: [] });
});

test("掲載必須ページの noindex と 404 の noindex 欠落は報告する (#299)", (t) => {
  const { broken } = check(
    t,
    {
      "index.html": robotsMeta("NONE"),
      "privacy/index.html": `${robotsMeta("follow, NoIndex")}${robotsMeta("all")}`,
      "404.html": "",
    },
    robotsRequired
  );
  const forbidden = "noindex のない robots meta タグ";
  assert.deepEqual(
    broken.map(({ source, expected }) => `${source}: ${expected}`).sort(),
    [
      "404.html: noindex の robots meta タグ",
      `index.html: ${forbidden}`,
      `privacy/index.html: ${forbidden}`,
    ]
  );
});

for (const [name, locs, page] of [
  ["プライバシーポリシー", [`${ORIGIN}/`], "/privacy/"],
  ["トップ", [`${ORIGIN}/privacy/`], "/"],
  [
    "外部オリジンにしかないプライバシーポリシー",
    [`${ORIGIN}/`, "https://other.example/privacy/"],
    "/privacy/",
  ],
  [
    "クエリ付きしかないプライバシーポリシー (#445)",
    [`${ORIGIN}/`, `${ORIGIN}/privacy/?preview=1`],
    "/privacy/",
  ],
  [
    "フラグメント付きしかないプライバシーポリシー (#445)",
    [`${ORIGIN}/`, `${ORIGIN}/privacy/#typo`],
    "/privacy/",
  ],
]) {
  test(`${name}の掲載がないサイトマップは報告する`, (t) => {
    const files = withSitemap(urlsetOf(...locs));
    assert.deepEqual(check(t, files, sitemapRequired).broken, [
      { source: "robots.txt", expected: `サイトマップの ${page}` },
    ]);
  });
}

test("robots.txt ファイルが欠落していれば報告する", (t) => {
  const { broken } = check(t, { "index.html": "" }, sitemapRequired);
  assert.deepEqual(broken, [missingDecl]);
});

for (const [name, line] of [
  ["Sitemap 行がない", ""],
  ["コメントアウトされた", `# Sitemap: ${ORIGIN}/sitemap-index.xml`],
  ["外部オリジンだけの", "Sitemap: https://other.example/sitemap.xml"],
  ["相対指定の", "Sitemap: /sitemap-index.xml"],
]) {
  test(`${name} robots.txt は報告する`, (t) => {
    const files = {
      "index.html": "",
      "robots.txt": `User-agent: *\nAllow: /\n${line}\n`,
      "sitemap-index.xml": sitemapIndex,
      "sitemap-0.xml": urlset,
    };
    const { broken } = check(t, files, sitemapRequired);
    assert.deepEqual(broken, [missingDecl]);
  });
}

const withSitemap = (sitemap0) => ({
  "index.html": "",
  "privacy/index.html": "",
  "robots.txt": robots,
  "sitemap-index.xml": sitemapIndex,
  "sitemap-0.xml": sitemap0,
});

const withRules = (rules) => ({
  ...withSitemap(urlsetOf(`${ORIGIN}/`, `${ORIGIN}/privacy/`)),
  "robots.txt": `${rules}\nSitemap: ${ORIGIN}/sitemap-index.xml\n`,
});

for (const [rules, disallow, pages] of [
  ["User-agent: *\nDisallow: /", "/", ["/", "/privacy/"]],
  [
    "user-agent: bot\r\nUser-Agent: * # all\r\n\r\ndisallow: /priv",
    "/priv",
    ["/privacy/"],
  ],
  [
    "User-agent: *\nAllow: /\nUser-agent: bot\nAllow: /privacy/\nUser-agent: *\nDisallow: /*acy/$",
    "/*acy/$",
    ["/privacy/"],
  ],
  // 非予約文字の符号化は元の文字と同じ (#378)。
  [
    "User-agent: *\nAllow: /\nDisallow: /%70rivacy/",
    "/%70rivacy/",
    ["/privacy/"],
  ],
]) {
  test(`必須ページを拒否する robots.txt は報告する: ${JSON.stringify(rules)} (#346)`, (t) => {
    assert.deepEqual(
      check(t, withRules(rules), sitemapRequired).broken,
      pages.map((page) => ({
        source: "robots.txt",
        disallow,
        expected: `${page} のクロール許可`,
      }))
    );
  });
}

for (const rules of [
  "User-agent: *\nAllow: /",
  "User-agent: *\nDisallow:",
  "User-agent: *\nDisallow: / ",
  "User-agent: *\nDisallow: /\nAllow: /",
  "User-agent: *\nDisallow: /\nAllow: /$\nAllow: /privacy/",
  "User-agent: *\nDisallow: /private/\n# Disallow: /",
  "User-agent: bot\nDisallow: /\n\nUser-agent: *\nAllow: /",
  // 予約文字の符号化は特殊文字や区切りにしない (#378)。
  "User-agent: *\nDisallow: /%2A\nDisallow: /privacy%2F\nDisallow: /privacy/%24",
  // 長さは正規化後で比べ、同じなら allow が勝つ (#378)。
  "User-agent: *\nDisallow: /%70rivacy/\nAllow: /privacy/",
]) {
  test(`必須ページを許可する robots.txt は通る: ${JSON.stringify(rules)} (#346)`, (t) => {
    assert.deepEqual(check(t, withRules(rules), sitemapRequired).broken, []);
  });
}

for (const path of ["/404.html", "/404", "/%34%30%34.html"]) {
  test(`サイトマップに 404 ページ ${path} を掲載すると失敗する (#352)`, (t) => {
    const loc = `${ORIGIN}${path}`;
    const files = {
      ...withSitemap(urlsetOf(`${ORIGIN}/`, `${ORIGIN}/privacy/`, loc)),
      "404.html": "",
    };
    assert.deepEqual(check(t, files, sitemapRequired).broken, [
      {
        source: "sitemap-0.xml",
        sitemap: loc,
        noindexPage: true,
        expected: "noindex でないページの掲載",
      },
    ]);
  });
}

test("トップとプライバシーポリシーの掲載先は通る", (t) => {
  const xml = urlsetOf(
    `${ORIGIN}/`,
    `${ORIGIN}/privacy/`,
    "https://other.example/missing"
  );
  assert.deepEqual(check(t, withSitemap(xml)), { count: 2, broken: [] });
});

for (const [name, files] of [
  ["index 経由の", withSitemap(urlsetOf(`${ORIGIN}/privcay/`))],
  [
    "robots.txt が直接案内する",
    {
      "index.html": "",
      "robots.txt": `Sitemap: ${ORIGIN}/sitemap-0.xml`,
      "sitemap-0.xml": urlsetOf(`${ORIGIN}/privcay/`),
    },
  ],
]) {
  test(`${name}サイトマップの存在しない掲載先は報告する`, (t) => {
    assert.deepEqual(check(t, files).broken, [
      {
        source: "sitemap-0.xml",
        sitemap: `${ORIGIN}/privcay/`,
        expected: "privcay/index.html",
      },
    ]);
  });
}

test("サイトマップに実在する画像をページとして掲載すると失敗する (#379)", (t) => {
  const loc = `${ORIGIN}/og-image.png`;
  const files = {
    ...withSitemap(urlsetOf(`${ORIGIN}/`, `${ORIGIN}/privacy/`, loc)),
    "og-image.png": PNG,
  };
  assert.deepEqual(check(t, files, sitemapRequired).broken, [
    { source: "sitemap-0.xml", sitemap: loc, expected: "HTML のページ" },
  ]);
});

const validUrlset = urlsetOf(`${ORIGIN}/`, `${ORIGIN}/privacy/`);
const twoLocs = `<loc>${ORIGIN}/</loc><loc>${ORIGIN}/privacy/</loc>`;
for (const [name, file, entry, extra] of [
  ["loc のない url", "sitemap-0.xml", "url", "<url/>"],
  ["loc が重複した url", "sitemap-0.xml", "url", `<url>${twoLocs}</url>`],
  ["loc のない sitemap", "sitemap-index.xml", "sitemap", "<sitemap/>"],
  [
    "loc が重複した sitemap",
    "sitemap-index.xml",
    "sitemap",
    `<sitemap><loc>${ORIGIN}/sitemap-0.xml</loc><loc>${ORIGIN}/sitemap-0.xml</loc></sitemap>`,
  ],
]) {
  test(`正常なエントリに混ざった${name}は報告する (#394)`, (t) => {
    const files = withSitemap(validUrlset);
    const root = entry === "url" ? "</urlset>" : "</sitemapindex>";
    files[file] = files[file].replace(root, `${extra}${root}`);
    assert.deepEqual(check(t, files, sitemapRequired).broken, [
      { source: file, expected: `<${entry}> ごとに 1 つの <loc>` },
    ]);
  });
}

test("相対指定と空の掲載先は報告する", (t) => {
  const { broken } = check(t, withSitemap(urlsetOf("/privacy/", "")));
  assert.deepEqual(
    broken.map((b) => b.expected),
    ["(解釈できない URL)", "(解釈できない URL)"]
  );
});

for (const [name, xml] of [
  ["XML でない", "not XML"],
  ["空の", ""],
  ["閉じタグが欠けた", "<urlset><url></urlset>"],
  ["途中で切れた", `<urlset><url><loc>${ORIGIN}/`],
  ["& が生の", urlsetOf(`${ORIGIN}/?a=1&b=2`)],
  ["urlset でない", "<html></html>"],
]) {
  test(`${name}サイトマップは XML の不備として報告する`, (t) => {
    assert.deepEqual(check(t, withSitemap(xml)).broken, [
      { source: "sitemap-0.xml", expected: "XML の urlset" },
    ]);
  });
}

const withUrlsetAttr = (value) =>
  withSitemap(
    validUrlset.replace("<urlset ", `<urlset data-label="${value}" `)
  );

for (const value of ["A &unknown; B", "A & B", "&#x110000;"]) {
  test(`サイトマップの属性値の不正な参照 ${value} は報告する (#398)`, (t) => {
    assert.deepEqual(check(t, withUrlsetAttr(value)).broken, [
      { source: "sitemap-0.xml", expected: "XML の urlset" },
    ]);
  });
}

test("サイトマップの属性値の定義済み参照と文字参照は通る (#398)", (t) => {
  const files = withUrlsetAttr("&amp;&lt;&gt;&quot;&apos;&#65;&#x41;");
  assert.deepEqual(check(t, files, sitemapRequired).broken, []);
});

test("favicon.svg の属性値に未宣言の実体参照があれば失敗する (#398)", (t) => {
  const files = {
    ...iconFiles,
    "favicon.svg": `<svg xmlns="http://www.w3.org/2000/svg" aria-label='A &unknown; B'/>`,
    "index.html": bothIcons,
  };
  assert.deepEqual(check(t, files).broken, [
    {
      source: "index.html",
      rel: "icon",
      href: "/favicon.svg",
      badContent: true,
      expected: "favicon.svg の SVG データ",
    },
  ]);
});

test("robots.txt が直接案内する XML でないサイトマップは報告する", (t) => {
  const { broken } = check(t, {
    ...withSitemap(urlset),
    "sitemap-index.xml": "not XML",
  });
  assert.deepEqual(broken, [
    { source: "sitemap-index.xml", expected: "XML の urlset か sitemapindex" },
  ]);
});

// 問い合わせリンクだけを本番と同じ既定値で検査する (#306)。
const contactRequired = {
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requireLangSections: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireCanonical: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSkipLink: false,
  requireSitemap: false,
  requireStylesheet: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};

for (const href of [
  "mailto:app@keroway.com",
  "MAILTO:app%40KEROWAY.com?subject=x",
]) {
  test(`トップに ${href} のリンクがあれば通る (#306)`, (t) => {
    const result = check(t, { "index.html": links(href) }, contactRequired);
    assert.deepEqual(result, { count: 1, broken: [] });
  });
}

const mail = links("mailto:app@keroway.com");
for (const [name, page] of [
  ["問い合わせカードを削除した", links("/")],
  ["宛先が空の", links("mailto:", "mailto:?subject=x")],
  ["宛先がアドレスでない", links("mailto:app", "mailto:a@b")],
  ["宛先が別アドレス (#310) の", links("mailto:app@example.invalid")],
  ["template 内にしかリンクがない", `<template>${mail}</template>`],
  ["hidden 内にしかリンクがない", `<div hidden>${mail}</div>`],
  [
    "リンク自身が inert の (#322)",
    '<a inert href="mailto:app@keroway.com">x</a>',
  ],
  ["inert な親の中にしかリンクがない (#322)", `<div inert>${mail}</div>`],
  ["noscript 内にしかリンクがない (#417)", `<noscript>${mail}</noscript>`],
]) {
  test(`${name}トップは失敗する (#306)`, (t) => {
    const files = { "index.html": page, "privacy/index.html": mail };
    assert.deepEqual(check(t, files, contactRequired).broken, [
      {
        source: "index.html",
        expected: "mailto:app@keroway.com の問い合わせリンク",
      },
    ]);
  });
}

// ポリシーの言語ごとの問い合わせ先を本番と同じ既定値で検査する (#340)。
const policyContactRequired = {
  ...contactRequired,
  requireLangSections: true,
  requirePolicyItems: false,
};
const otherMail = links("mailto:support@example.invalid");
const missingContact = (lang) => ({
  source: "privacy/index.html",
  expected: `<section lang="${lang}"> 内の mailto:app@keroway.com の問い合わせリンク`,
});

for (const [name, ja, en, missing] of [
  ["日英とも公式窓口なら通る", mail, mail, []],
  ["日英とも別アドレスなら失敗する", otherMail, otherMail, ["ja", "en"]],
  ["日本語だけ別アドレスなら失敗する", otherMail, mail, ["ja"]],
  ["英語だけ別アドレスなら失敗する", mail, otherMail, ["en"]],
  ["英語のリンクが hidden なら失敗する", mail, `<p hidden>${mail}</p>`, ["en"]],
  [
    "英語のリンクがセクションの外なら失敗する",
    mail,
    `<p>x</p></section>${mail}<section>`,
    ["en"],
  ],
]) {
  test(`ポリシーの問い合わせ先は${name} (#340)`, (t) => {
    const files = {
      "index.html": mail,
      "privacy/index.html": `${langSection("ja", `<p>本文</p>${ja}`)}${langSection("en", `<p>本文</p>${en}`)}`,
    };
    assert.deepEqual(
      check(t, files, policyContactRequired).broken,
      missing.map(missingContact)
    );
  });
}

// href が公式窓口でも、読者がコピーする表示アドレスを照合する (#538)。
const shownLink = (text) => `<a href="mailto:app@keroway.com">${text}</a>`;
const officialLink = shownLink("<code>app@keroway.com</code>");
const wrongShown = (source, address) => ({
  source,
  expected: `問い合わせリンクの表示アドレス app@keroway.com (表示: ${address})`,
});
const checkShown = (t, top, ja, en) =>
  check(
    t,
    {
      "index.html": top,
      "privacy/index.html": `${langSection("ja", `<p>本文</p>${ja}`)}${langSection("en", `<p>本文</p>${en}`)}`,
    },
    policyContactRequired
  ).broken;

for (const [name, text] of [
  ["現行のトップの本文", "\n  app@keroway.com へメールする\n"],
  ["code で囲んだ本文", "\n  <code>app@keroway.com</code>\n"],
  ["ドメインの大文字と和文の続く本文", "app@KEROWAY.comへ。"],
  ["アドレスのない本文", "メールする"],
  ["名前付き参照で書いた公式窓口", "app&commat;keroway&period;com"],
  ["二重にエスケープした参照の本文", "app&#38;commat;example.invalid"],
  ["隠れた別アドレスを含む本文", "<span hidden>a@example.invalid</span>x"],
  [
    "ブロック要素で区切った本文",
    "<div>Contact</div><div>app@keroway.com</div><p>x</p>",
  ],
]) {
  test(`問い合わせリンクは${name}なら通る (#538)`, (t) => {
    const link = shownLink(text);
    assert.deepEqual(checkShown(t, link, link, link), []);
  });
}

for (const [name, text, address] of [
  ["別アドレス", "app@example.invalid へメールする", "app@example.invalid"],
  [
    "code 内の別アドレス",
    "<code>app@example.invalid</code>",
    "app@example.invalid",
  ],
  [
    "要素で分けた別アドレス",
    "<span>app@</span><!-- --><wbr>example.invalid",
    "app@example.invalid",
  ],
  ["数値参照の別アドレス", "app&#64;example.invalid", "app@example.invalid"],
  [
    "commat の参照の別アドレス",
    "app&commat;example.invalid",
    "app@example.invalid",
  ],
  [
    "要素で分断した参照を含むアドレス",
    "app@keroway&per<span>iod;</span>com",
    "app@keroway",
  ],
  [
    "period の参照の別アドレス",
    "app@keroway&period;com&period;invalid",
    "app@keroway.com.invalid",
  ],
  ["ローカル部の大文字小文字違い", "App@keroway.com", "App@keroway.com"],
]) {
  test(`トップの問い合わせリンクの本文が${name}なら失敗する (#538)`, (t) => {
    assert.deepEqual(
      checkShown(t, shownLink(text), officialLink, officialLink),
      [wrongShown("index.html", address)]
    );
  });

  for (const lang of ["ja", "en"]) {
    test(`ポリシー (${lang}) の問い合わせリンクの本文が${name}なら失敗する (#538)`, (t) => {
      const [ja, en] = ["ja", "en"].map((l) =>
        l === lang ? shownLink(text) : officialLink
      );
      assert.deepEqual(checkShown(t, officialLink, ja, en), [
        wrongShown("privacy/index.html", address),
      ]);
    });
  }
}

// 言語セクションだけを本番と同じ既定値で検査する (#311)。
const langRequired = {
  requirePolicyItems: false,
  requireHomeLink: false,
  requirePrivacyLink: false,
  requireRootLang: false,
  requirePolicyDate: false,
  requireIcons: false,
  requireCanonical: false,
  requireContactLink: false,
  requireNotFoundPage: false,
  requireRobots: false,
  requireSkipLink: false,
  requireSitemap: false,
  requireStylesheet: false,
  requireOgImage: false,
  requireOgText: false,
  requireViewport: false,
  requireMetaDescription: false,
  requireNotFoundBody: false,
  requireMainH1: false,
  requireAriaCurrent: false,
};

test("日英の本文があれば入れ子の section でも通る (#311)", (t) => {
  const nested = "<section><h3>x</h3></section><p><strong>body</strong></p>";
  const page = `${langSection("ja")}${langSection("en", nested)}`;
  const result = check(t, { "privacy/index.html": page }, langRequired);
  assert.deepEqual(result, { count: 1, broken: [] });
});

for (const [lang, other] of [
  ["ja", "en"],
  ["en", "ja"],
]) {
  for (const [name, section] of [
    ["削除した", ""],
    ["見出しだけにした", langSection(lang, "")],
    [
      "空白の文字参照だけにした (#335)",
      langSection(lang, "<p>&nbsp;&nbsp &#160;&#xA0;&#X3000;&emsp;&Tab;</p>"),
    ],
    ["ゼロ幅スペースだけにした (#476)", langSection(lang, "<p>\u200B</p>")],
    [
      "ゼロ幅スペースの数値文字参照だけにした (#476)",
      langSection(lang, "<p>&#8203;&#x200B;</p>"),
    ],
    [
      "ゼロ幅スペースの名前付き参照だけにした (#476)",
      langSection(lang, "<p>&ZeroWidthSpace;&NegativeThinSpace;</p>"),
    ],
    ["中点だけにした (#484)", langSection(lang, "<p>・</p>")],
    [
      "区切り記号の文字参照だけにした (#484)",
      langSection(lang, "<p>&middot; &#x30FB; &amp;</p>"),
    ],
    ["コメントだけにした", langSection(lang, "<!-- <p>x</p> -->")],
    ["hidden にした", `<div hidden>${langSection(lang)}</div>`],
    ["本文を hidden にした", langSection(lang, "<p hidden>x</p>")],
    ["template に入れた", `<template>${langSection(lang)}</template>`],
  ]) {
    test(`${lang} のセクションを${name}ポリシーは失敗する (#311)`, (t) => {
      // 後続のテキストは欠落した言語の本文に数えない。
      const page = `${section}${langSection(other)}<footer>f</footer>`;
      const { broken } = check(t, { "privacy/index.html": page }, langRequired);
      assert.deepEqual(broken, [
        {
          source: "privacy/index.html",
          expected: `本文を持つ <section lang="${lang}">`,
        },
      ]);
    });
  }
}

for (const body of [
  "&nbsp;text&nbsp;",
  "&#x41;",
  // "&middot;" という文字列として表示される (#484)。
  "&#38;middot;",
  // ゼロ幅スペースを含んでも、他に文字があれば本文 (#476)。
  "\u200Btext",
  "te&#8203;xt",
  "&ZeroWidthSpace;text",
]) {
  test(`文字参照を含む本文 ${body} は通る (#335)`, (t) => {
    const page = `${langSection("ja")}${langSection("en", `<p>${body}</p>`)}`;
    const result = check(t, { "privacy/index.html": page }, langRequired);
    assert.deepEqual(result, { count: 1, broken: [] });
  });
}

// 言語セクション内の項目を本番と同じ既定値で検査する (#356)。
const itemsRequired = { ...langRequired, requirePolicyItems: true };
const missingItem = (lang, n) => ({
  source: "privacy/index.html",
  expected: `<section lang="${lang}"> の項目 ${n} の見出し (h3) と本文`,
});

test("日英とも項目 1〜7 が揃っていれば通る (#356)", (t) => {
  const items = policyItems({
    1: "<h3><span>1.</span> 項目</h3><h4>小見出し</h4><ul><li>本文</li></ul>",
  });
  const page = `${langSection("ja", items)}${langSection("en", items)}`;
  const result = check(t, { "privacy/index.html": page }, itemsRequired);
  assert.deepEqual(result.broken, []);
});

for (const [name, item] of [
  ["番号を文字参照で書いた", "<h3>1&#46; 項目</h3><p>本文</p>"],
  [
    "項目名にゼロ幅スペースと文字が混在する (#495)",
    "<h3>1.&#8203;項目\u200B</h3><p>本文</p>",
  ],
  ["本文が中点を含む英語 (#484)", "<h3>1. Data</h3><p>・ None &middot;</p>"],
  [
    "途中に hidden の見出しがある",
    "<h3>1. 項目</h3><div hidden><h3>補足</h3></div><p>本文</p>",
  ],
  [
    "本文が open 付き details にある (#546)",
    "<h3>1. 項目</h3><details open><summary>s</summary><p>本文</p></details>",
  ],
  [
    "見出しと本文が閉じた details の summary にある (#546)",
    "<details><summary><h3>1. 項目</h3><p>本文</p></summary></details>",
  ],
]) {
  test(`項目 1 の${name}ポリシーは通る (#356)`, (t) => {
    const items = policyItems({ 1: item });
    const page = `${langSection("ja", items)}${langSection("en", items)}`;
    const result = check(t, { "privacy/index.html": page }, itemsRequired);
    assert.deepEqual(result.broken, []);
  });
}

test("言語セクションの外の見出しは項目に数えない (#356)", (t) => {
  const ja = langSection("ja", policyItems({ 1: "" })).replace(
    "<h2>見出し</h2>",
    "<p>本文</p>"
  );
  const page = `<h3>1. 項目</h3>${ja}${langSection("en", policyItems())}`;
  const files = { "privacy/index.html": page };
  assert.deepEqual(check(t, files, itemsRequired).broken, [
    missingItem("ja", 1),
  ]);
});

for (const [name, item] of [
  ["削除した", ""],
  ["見出しだけにした", "<h3>1. 項目</h3>"],
  ["本文だけにした", "<p>本文</p>"],
  ["見出しを番号だけにした (#473)", "<h3>1.</h3><p>本文</p>"],
  [
    "見出しを番号と空白だけにした (#473)",
    "<h3>1. &nbsp;&#32;\n </h3><p>本文</p>",
  ],
  [
    "項目名をゼロ幅スペースの実文字だけにした (#495)",
    "<h3>1.\u200B</h3><p>本文</p>",
  ],
  [
    "項目名をゼロ幅スペースの数値参照だけにした (#495)",
    "<h3>1.&#8203;&#x200B;</h3><p>本文</p>",
  ],
  [
    "項目名をゼロ幅スペースの名前付き参照だけにした (#495)",
    "<h3>1.&ZeroWidthSpace;</h3><p>本文</p>",
  ],
  [
    "項目名を hidden にした (#473)",
    "<h3>1. <span hidden>項目</span></h3><p>本文</p>",
  ],
  ["本文を hidden にした", "<h3>1. 項目</h3><p hidden>本文</p>"],
  ["見出しを hidden にした", "<h3 hidden>1. 項目</h3><p>本文</p>"],
  ["本文を中点だけにした (#484)", "<h3>1. 項目</h3><p>・</p>"],
  ["本文を &middot; だけにした (#484)", "<h3>1. 項目</h3><p>&middot;</p>"],
  [
    "本文を区切り記号の数値参照だけにした (#484)",
    "<h3>1. 項目</h3><p>&#x30FB;&#183;</p>",
  ],
  [
    "本文をセミコロンなしの区切り記号参照だけにした (#484)",
    "<h3>1. 項目</h3><p>&middot &amp</p>",
  ],
  ["template に入れた", `<template>${policyItem(1)}</template>`],
  [
    "本文を閉じた details に入れた (#546)",
    "<h3>1. 項目</h3><details><summary></summary><p>本文</p></details>",
  ],
  [
    "見出しを閉じた details に入れた (#546)",
    "<details><summary>s</summary><h3>1. 項目</h3></details><p>本文</p>",
  ],
  [
    "本文を noscript に入れた (#444)",
    "<h3>1. 項目</h3><noscript><p>本文</p></noscript>",
  ],
  [
    "見出しを noscript に入れた (#444)",
    "<noscript><h3>1. 項目</h3></noscript><p>本文</p>",
  ],
]) {
  for (const [lang, other] of [
    ["ja", "en"],
    ["en", "ja"],
  ]) {
    test(`${lang} の項目 1 を${name}ポリシーは失敗する (#356)`, (t) => {
      const page = `${langSection(lang, policyItems({ 1: item }))}${langSection(other, policyItems())}`;
      const files = { "privacy/index.html": page };
      assert.deepEqual(check(t, files, itemsRequired).broken, [
        missingItem(lang, 1),
      ]);
    });
  }
}

test("英語版の項目 2 の本文だけを noscript に入れると失敗する (#444)", (t) => {
  const items = policyItems({
    2: "<h3>2. 項目</h3><noscript><p>本文</p></noscript>",
  });
  const page = `${langSection("ja", policyItems())}${langSection("en", items)}`;
  const files = { "privacy/index.html": page };
  assert.deepEqual(check(t, files, itemsRequired).broken, [
    missingItem("en", 2),
  ]);
});

// プライバシーポリシーへの導線だけを本番と同じ既定値で検査する (#312)。
const privacyRequired = { ...contactRequired, requirePrivacyLink: true };
privacyRequired.requireContactLink = false;

for (const href of [
  "/privacy",
  "/privacy/",
  "privacy#top",
  `${ORIGIN}/privacy/`,
]) {
  test(`トップに ${href} のリンクがあれば通る (#312)`, (t) => {
    const files = { "index.html": links(href), "privacy/index.html": "" };
    assert.deepEqual(check(t, files, privacyRequired).broken, []);
  });
}

const toPrivacy = links("/privacy");
for (const [name, page] of [
  ["全リンクがトップに戻る", links("/", "/", "/")],
  [
    "外部オリジンの /privacy/ しかない",
    links("https://other.example/privacy/"),
  ],
  ["template 内にしかリンクがない", `<template>${toPrivacy}</template>`],
  ["hidden 内にしかリンクがない", `<div hidden>${toPrivacy}</div>`],
  ["リンク自身が inert の (#328)", '<a inert href="/privacy">x</a>'],
  ["inert な祖先内にしかリンクがない (#328)", `<div inert>${toPrivacy}</div>`],
]) {
  test(`${name}トップは失敗する (#312)`, (t) => {
    const files = { "index.html": page, "privacy/index.html": toPrivacy };
    assert.deepEqual(check(t, files, privacyRequired).broken, [
      { source: "index.html", expected: "/privacy/ へのリンク" },
    ]);
  });
}

test("404 のリンクがすべてトップを指すと失敗する (#347)", (t) => {
  const files = {
    "index.html": toPrivacy,
    "404.html": links("/", "/"),
    "privacy/index.html": "",
  };
  assert.deepEqual(check(t, files, privacyRequired).broken, [
    { source: "404.html", expected: "/privacy/ へのリンク" },
  ]);
});

test("404 に /privacy/ への導線があれば通る (#347)", (t) => {
  const files = {
    "index.html": toPrivacy,
    "404.html": `${links("/")}${toPrivacy}`,
    "privacy/index.html": "",
  };
  assert.deepEqual(check(t, files, privacyRequired).broken, []);
});

for (const [name, page, ok] of [
  [
    "ページ相対の privacy 2 件しかないと失敗する",
    links("privacy", "privacy"),
    false,
  ],
  ["ルート相対の /privacy は通る", links("/privacy", "/privacy"), true],
  [
    "base で基準を固定した相対リンクは通る",
    `<base href="/">${links("privacy")}`,
    true,
  ],
]) {
  test(`404 は${name} (#382)`, (t) => {
    const files = {
      "index.html": toPrivacy,
      "404.html": page,
      "privacy/index.html": "",
    };
    // ページ相対のリンク切れの報告 (#450) は除き、必須導線の報告だけを比べる。
    assert.deepEqual(
      check(t, files, privacyRequired).broken.filter((b) => !("href" in b)),
      ok ? [] : [{ source: "404.html", expected: "/privacy/ へのリンク" }]
    );
  });
}

for (const [rel, name, body] of [
  ["stylesheet", "a.css", CSS],
  ["icon", "favicon.svg", SVG],
  ["apple-touch-icon", "apple-touch-icon.png", PNG],
]) {
  test(`404 のページ相対の ${rel} は失敗する (#386)`, (t) => {
    const files = {
      "404.html": `<link rel="${rel}" href="${name}">`,
      [name]: body,
    };
    const { broken } = check(t, files);
    assert.equal(broken.length, 1);
    assert.equal(broken[0].href, name);
    assert.ok(broken[0].expected.endsWith(`/x/${name}`), broken[0].expected);
  });

  test(`404 のルート相対の ${rel} は通る (#386)`, (t) => {
    const files = {
      "404.html": `<link rel="${rel}" href="/${name}">`,
      [name]: body,
    };
    assert.deepEqual(check(t, files).broken, []);
  });
}

test("404 の本文だけが相対リンクなら、正しいリンクが残っていても失敗する (#450)", (t) => {
  const files = {
    "404.html": links("privacy/", "/privacy/"),
    "privacy/index.html": "",
  };
  const { broken } = check(t, files);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].href, "privacy/");
  assert.ok(broken[0].expected.endsWith("/x/privacy/index.html"));
});

test("404 のルート相対リンクと同じ文書内のフラグメントは通る (#450)", (t) => {
  const hrefs = ["/", "/privacy/", "", "#", "#top", "#main", "#%E6%9C%AC"];
  const files = {
    "404.html": `${skip("#main")}${links(...hrefs)}<main id="main"><h2 id="本"></h2></main>`,
    "index.html": "",
    "privacy/index.html": "",
  };
  assert.deepEqual(check(t, files).broken, []);
});

test("404 の同じ文書内にない id のフラグメントは失敗する (#450)", (t) => {
  const files = { "404.html": links("#missing") };
  assert.deepEqual(check(t, files).broken, [
    {
      source: "404.html",
      href: "#missing",
      expected: '404.html の id="missing"',
    },
  ]);
});

test("inert のリンクの他に操作できる導線があれば通る (#328)", (t) => {
  const page = `<a inert href="/privacy">x</a><div inert>${toPrivacy}</div>${toPrivacy}`;
  const files = { "index.html": page, "privacy/index.html": "" };
  assert.deepEqual(check(t, files, privacyRequired).broken, []);
});

const untabbable = (href) => `<a tabindex="-1" href="${href}">x</a>`;
const contact = "mailto:app@keroway.com";

// 404 とプライバシーポリシーからサポートトップへ戻る導線を検査する (#374, #565)。
const homeRequired = { ...lenient, requireHomeLink: true };
const missingHome = {
  source: "404.html",
  expected: "サポートトップ (/) へのリンク",
};

for (const [name, page, ok] of [
  ["/ へのリンクがあれば通る", links("/"), true],
  ["完全な URL のトップへのリンクがあれば通る", links(`${ORIGIN}/`), true],
  [
    "リンク 3 件がすべて /privacy を指すと失敗する",
    links("/privacy", "/privacy", "/privacy"),
    false,
  ],
  [
    "外部オリジンのトップしかないと失敗する",
    links("https://other.example/"),
    false,
  ],
  [
    "hidden 内にしか導線がないと失敗する",
    `<div hidden>${links("/")}</div>`,
    false,
  ],
  ["Tab 順から外れた導線しかないと失敗する", untabbable("/"), false],
  ["ページ内リンクしかないと失敗する", links("#top"), false],
  ["相対リンク ../ しかないと失敗する", links("../", "../", "../"), false],
  ["相対リンク ./ しかないと失敗する", links("./"), false],
  [
    "base で基準を固定した相対リンクは通る",
    `<base href="/">${links("./")}`,
    true,
  ],
]) {
  test(`404 は${name} (#374)`, (t) => {
    const files = {
      "index.html": "",
      "404.html": page,
      "privacy/index.html": links("/"),
    };
    // ページ相対のリンク切れの報告 (#450) は除き、必須導線の報告だけを比べる。
    assert.deepEqual(
      check(t, files, homeRequired).broken.filter((b) => !("href" in b)),
      ok ? [] : [missingHome]
    );
  });
}

for (const [name, page, ok] of [
  ["トップへのリンクが 1 本残れば通る", links("/", "#top"), true],
  ["相対リンク ../ があれば通る", links("../"), true],
  ["トップへのリンクが全て消えると失敗する", links(contact), false],
  [
    "hidden 内にしか導線がないと失敗する",
    `<div hidden>${links("/")}</div>`,
    false,
  ],
  [
    "download 付きの導線しかないと失敗する",
    '<a download href="/">x</a>',
    false,
  ],
]) {
  test(`プライバシーポリシーは${name} (#565)`, (t) => {
    const files = {
      "index.html": "",
      "404.html": links("/"),
      "privacy/index.html": page,
    };
    assert.deepEqual(
      check(t, files, homeRequired).broken.filter((b) => !("href" in b)),
      ok ? [] : [{ ...missingHome, source: "privacy/index.html" }]
    );
  });
}

for (const [name, rest, ok] of [
  ["しかないと失敗する", "", false],
  ["の他に Tab で選べる導線があれば通る", links(contact, "/privacy"), true],
]) {
  test(`Tab 順から外れた問い合わせリンク${name} (#370)`, (t) => {
    const page = `${untabbable(contact)}${rest}`;
    const files = { "index.html": page, "privacy/index.html": "" };
    const options = { ...contactRequired, requirePrivacyLink: false };
    assert.deepEqual(
      check(t, files, options).broken,
      ok
        ? []
        : [{ source: "index.html", expected: `${contact} の問い合わせリンク` }]
    );
  });

  for (const lang of ["ja", "en"]) {
    test(`ポリシーの ${lang} で Tab 順から外れた問い合わせリンク${name} (#370)`, (t) => {
      const section = (l) =>
        langSection(
          l,
          `<p>本文</p>${l === lang ? `${untabbable(contact)}${rest}` : mail}`
        );
      const files = {
        "index.html": mail,
        "privacy/index.html": `${section("ja")}${section("en")}`,
      };
      assert.deepEqual(
        check(t, files, policyContactRequired).broken,
        ok ? [] : [missingContact(lang)]
      );
    });
  }

  for (const source of ["index.html", "404.html"]) {
    test(`${source} の Tab 順から外れた /privacy/ への導線${name} (#370)`, (t) => {
      const files = {
        "index.html": toPrivacy,
        "privacy/index.html": "",
        [source]: `${untabbable("/privacy")}${rest}`,
      };
      assert.deepEqual(
        check(t, files, privacyRequired).broken,
        ok ? [] : [{ source, expected: "/privacy/ へのリンク" }]
      );
    });
  }
}

const downloadable = (href) => `<a download href="${href}">x</a>`;

for (const [name, rest, ok] of [
  ["しかないと失敗する", "", false],
  ["の他に通常の導線があれば通る", toPrivacy, true],
]) {
  test(`トップの download 付き /privacy/ リンク${name} (#454)`, (t) => {
    const files = {
      "index.html": `${downloadable("/privacy/").repeat(3)}${rest}`,
      "privacy/index.html": "",
    };
    assert.deepEqual(
      check(t, files, privacyRequired).broken,
      ok ? [] : [{ source: "index.html", expected: "/privacy/ へのリンク" }]
    );
  });
}

test("download 付きリンクも遷移先の実在は確認する (#454)", (t) => {
  const files = { "index.html": downloadable("/missing.pdf") };
  const { broken } = check(t, files);
  assert.equal(broken.length, 1);
  assert.equal(broken[0].href, "/missing.pdf");
});

// 404 の <main> の見出しと本文だけを検査する (#411)。
const notFoundBodyRequired = { ...lenient, requireNotFoundBody: true };
const missingNotFoundBody = {
  source: "404.html",
  expected: "<main> 内の空でない見出しと本文",
};
const shared = `<header>${links("/privacy")}</header>`;
const mainOf = (inner) => `${shared}<main id="main">${inner}</main>`;

for (const [name, page, ok] of [
  ["見出しと本文があれば通る", mainOf("<h1>見出し</h1><p>本文</p>"), true],
  ["main が空だと失敗する", mainOf(""), false],
  ["見出しだけだと失敗する", mainOf("<h1>見出し</h1>"), false],
  ["本文だけだと失敗する", mainOf("<p>本文</p>"), false],
  [
    "空白だけの見出しと本文だと失敗する",
    mainOf("<h1> </h1><p>&nbsp;</p>"),
    false,
  ],
  [
    "hidden の中にしかないと失敗する",
    mainOf("<div hidden><h1>見出し</h1><p>本文</p></div>"),
    false,
  ],
  [
    "template の中にしかないと失敗する",
    mainOf("<template><h1>見出し</h1><p>本文</p></template>"),
    false,
  ],
  [
    "閉じた details の中の本文しかないと失敗する",
    mainOf("<h1>見出し</h1><details><summary></summary><p>本文</p></details>"),
    false,
  ],
  [
    "noscript の中にしか本文がないと失敗する",
    mainOf("<h1>見出し</h1><noscript><p>本文</p></noscript>"),
    false,
  ],
  [
    "main の外にしか本文がないと失敗する",
    `<h1>見出し</h1><p>本文</p><main id="main"></main>`,
    false,
  ],
  ["main がないと失敗する", `${shared}<h1>見出し</h1><p>本文</p>`, false],
  // リンクのラベル・区切り記号・summary は説明文にしない (#477)。
  [
    "見出しと戻るリンクだけだと失敗する",
    mainOf('<h1>見出し</h1><p><a href="/">戻る</a></p>'),
    false,
  ],
  [
    "説明段落を消して区切り付きの導線と折りたたみが残ると失敗する",
    mainOf(
      '<h1>見出し</h1><p><a href="/">戻る</a> ・ &middot; &#x30FB; <a href="/privacy/"><span>方針</span></a></p><details><summary><span>のぞく</span></summary><p>中身</p></details>'
    ),
    false,
  ],
  [
    "説明と導線が揃えば通る",
    mainOf('<h1>見出し</h1><p>説明です。</p><p><a href="/">戻る</a></p>'),
    true,
  ],
  [
    "リンクを含む説明文は通る",
    mainOf('<h1>見出し</h1><p><a href="/">トップ</a>からお探しください</p>'),
    true,
  ],
]) {
  test(`404 の ${name} (#411)`, (t) => {
    const files = {
      "index.html": "",
      "404.html": page,
      "privacy/index.html": "",
    };
    assert.deepEqual(
      check(t, files, notFoundBodyRequired).broken,
      ok ? [] : [missingNotFoundBody]
    );
  });
}

test("index.html の main が空でも 404 の本文検査は対象にしない (#411)", (t) => {
  const files = {
    "index.html": mainOf(""),
    "404.html": mainOf("<h1>見出し</h1><p>本文</p>"),
    "privacy/index.html": "",
  };
  assert.deepEqual(check(t, files, notFoundBodyRequired).broken, []);
});

// トップとプライバシーポリシーの <main> の h1 だけを検査する (#478)。
const mainH1Required = { ...lenient, requireMainH1: true };

for (const [name, inner, ok] of [
  ["h1 があれば通る", "<h1>見出し</h1>", true],
  ["h1 内の要素のテキストは通る", "<h1><span>見出し</span></h1>", true],
  ["h1 を削除して h2 だけだと失敗する", "<h2>見出し</h2><p>本文</p>", false],
  ["h1 が空だと失敗する", "<h1> &#x200B; </h1><h2>見出し</h2>", false],
  ["h1 に hidden があると失敗する", "<h1 hidden>見出し</h1>", false],
  [
    "h1 の祖先が hidden だと失敗する",
    "<div hidden><h1>見出し</h1></div>",
    false,
  ],
  ["h1 が template の中だと失敗する", "<template><h1>x</h1></template>", false],
  ["h1 が noscript の中だと失敗する", "<noscript><h1>x</h1></noscript>", false],
]) {
  for (const source of ["index.html", "privacy/index.html"]) {
    test(`${source} の ${name} (#478)`, (t) => {
      const files = {
        "index.html": mainOf("<h1>見出し</h1>"),
        "privacy/index.html": mainOf("<h1>見出し</h1>"),
        [source]: mainOf(inner),
      };
      assert.deepEqual(
        check(t, files, mainH1Required).broken,
        ok ? [] : [{ source, expected: "<main> 内の空でない h1" }]
      );
    });
  }
}

test("main の外の h1 は数えない (#478)", (t) => {
  const page = `<h1>見出し</h1>${mainOf("")}`;
  const files = { "index.html": page, "privacy/index.html": page };
  assert.equal(check(t, files, mainH1Required).broken.length, 2);
});

// 最終更新日だけを本番と同じ既定値で検査する (#318)。
const dateRequired = { ...langRequired, requireLangSections: true };
dateRequired.requirePolicyDate = true;
const bothLangs = `${langSection("ja")}${langSection("en")}`;

test("日英の本文と最終更新日があれば通る (#318)", (t) => {
  const files = { "privacy/index.html": `${policyDate}${bothLangs}` };
  assert.deepEqual(check(t, files, dateRequired).broken, []);
});

for (const [name, date] of [
  ["削除した", ""],
  ["datetime をなくした", "<p><time>2026-06-07</time></p>"],
  ["datetime が日付でない", '<time datetime="soon">soon</time>'],
  ["表示テキストを空にした", '<time datetime="2026-06-07"> </time>'],
  ["ダッシュ表示にした (#329)", '<time datetime="2026-06-07">—</time>'],
  [
    "datetime と違う日付表示にした (#329)",
    '<time datetime="2026-06-07">2026-06-06</time>',
  ],
  [
    "存在しない日にした (#342)",
    '<time datetime="2026-02-30">2026-02-30</time>',
  ],
  [
    "存在しない月にした (#342)",
    '<time datetime="2026-13-01">2026-13-01</time>',
  ],
  ["0 日にした (#342)", '<time datetime="2026-06-00">2026-06-00</time>'],
  [
    "通常年の 2 月 29 日にした (#342)",
    '<time datetime="2026-02-29">2026-02-29</time>',
  ],
  ["hidden にした", `<div hidden>${policyDate}</div>`],
  [
    "閉じた details に入れた (#546)",
    `<details><summary>s</summary>${policyDate}</details>`,
  ],
  [
    "閉じた details の中だけに書いた (#546)",
    '<time datetime="2026-06-07"><details><summary></summary>2026-06-07</details></time>',
  ],
  ["template に入れた", `<template>${policyDate}</template>`],
  ["noscript に入れた (#444)", `<noscript>${policyDate}</noscript>`],
  [
    "noscript の中だけに書いた (#444)",
    '<time datetime="2026-06-07"><noscript>2026-06-07</noscript></time>',
  ],
  [
    "hidden の span で隠した (#336)",
    '<time datetime="2026-06-07"><span hidden>2026-06-07</span></time>',
  ],
  [
    "template の中だけに書いた (#336)",
    '<time datetime="2026-06-07"><template>2026-06-07</template></time>',
  ],
  [
    "空の span にした (#336)",
    '<time datetime="2026-06-07"><span></span></time>',
  ],
  [
    "span 内で違う日付にした (#336)",
    '<time datetime="2026-06-07"><span>2026-06-06</span></time>',
  ],
  ["br で分断した (#336)", '<time datetime="2026-06-07">2026-06-<br>07</time>'],
  [
    "閉じずに残した (#336)",
    '<time datetime="2026-06-07"><span>2026-06-07</span>',
  ],
]) {
  test(`最終更新日を${name}ポリシーは失敗する (#318)`, (t) => {
    const files = { "privacy/index.html": `${date}${bothLangs}` };
    assert.deepEqual(check(t, files, dateRequired).broken, [
      {
        source: "privacy/index.html",
        expected: "最終更新日の <time datetime>",
      },
    ]);
  });
}

for (const [name, date] of [
  [
    "open 付き details",
    `<details open><summary>s</summary>${policyDate}</details>`,
  ],
  [
    "閉じた details の summary",
    `<details><summary>${policyDate}</summary></details>`,
  ],
]) {
  test(`最終更新日が${name}にあるポリシーは通る (#546)`, (t) => {
    const files = { "privacy/index.html": `${date}${bothLangs}` };
    assert.deepEqual(check(t, files, dateRequired).broken, []);
  });
}

test("うるう年の 2 月 29 日の最終更新日は通る (#342)", (t) => {
  const date = '<time datetime="2028-02-29">2028-02-29</time>';
  const files = { "privacy/index.html": `${date}${bothLangs}` };
  assert.deepEqual(check(t, files, dateRequired).broken, []);
});

for (const [name, inner] of [
  ["span で囲んだ", "<span>2026-06-07</span>"],
  ["複数の要素に分けた", "<span>2026</span>-<b>06</b>-07"],
  ["隠れた補足を持つ", "2026-06-07<span hidden>旧版</span>"],
  ["noscript の補足を持つ (#444)", "2026-06-07<noscript><br>旧版</noscript>"],
  ["入れ子の time で囲んだ", "<time>2026</time>-06-07"],
]) {
  test(`表示が datetime と一致する${name}最終更新日は通る (#336)`, (t) => {
    const date = `<time datetime="2026-06-07">${inner}</time>`;
    const files = { "privacy/index.html": `${date}${bothLangs}` };
    assert.deepEqual(check(t, files, dateRequired).broken, []);
  });
}

// open のない dialog の中身は表示も操作もできない (#483)。
for (const [name, wrap, shown] of [
  ["閉じた dialog の中だけだと数えない", (s) => `<dialog>${s}</dialog>`, false],
  [
    "閉じた dialog の入れ子の中だと数えない",
    (s) => `<dialog open><dialog><div></div>${s}</dialog></dialog>`,
    false,
  ],
  [
    "open 付き dialog の中なら数える",
    (s) => `<dialog open>${s}</dialog>`,
    true,
  ],
  ["閉じた dialog の後なら数える", (s) => `<dialog></dialog>${s}`, true],
  // popover は初期状態で閉じている (#490)。
  ["popover の中だけだと数えない", (s) => `<div popover>${s}</div>`, false],
  [
    "popover=auto の中だけだと数えない",
    (s) => `<div popover="auto">${s}</div>`,
    false,
  ],
  [
    "popover=manual の中だけだと数えない",
    (s) => `<div popover="manual">${s}</div>`,
    false,
  ],
  [
    "open 付きでも popover の dialog の中だと数えない",
    (s) => `<dialog open popover>${s}</dialog>`,
    false,
  ],
  ["popover の後なら数える", (s) => `<div popover></div>${s}`, true],
]) {
  test(`必須要素は${name} (#483, #490)`, () => {
    const found = findLinks(
      `<main id="main">${wrap(
        '<h1>Title</h1><p>Body</p><a href="/privacy/">Privacy</a><a href="mailto:app@keroway.com">Mail</a><a class="skip-link" href="#main">Skip</a>'
      )}</main>`
    );
    assert.deepEqual(
      [found.mainH1, found.mainBody, found.hasContactLink],
      [shown, shown, shown]
    );
    assert.equal(found.usableLinks.length, shown ? 3 : 0);
    assert.equal(found.usableSkipTargets.length, shown ? 1 : 0);
  });
}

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
  const { broken } = checkInternalLinks(dist, ORIGIN, lenient);
  assert.deepEqual(
    broken.map((b) => b.href),
    [escaping, "/%00"]
  );
});
