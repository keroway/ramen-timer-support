#!/usr/bin/env node
// check-csp-scripts.mjs の回帰検査 (#130)。CSP の script-src 'self' に反する
// script を検知でき、許可すべきものは誤検知しないことを確認する。

import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  checkCspPolicy,
  checkHeaders,
  extractCsp,
  findCssViolations,
  findViolations,
  readSiteOrigin,
} from "./check-csp-scripts.mjs";
import { runViaBothPaths } from "./entrypoint-fixture.mjs";

test("実パスでもシンボリックリンク経由でも同じ違反を報告する (#288)", (t) => {
  const results = runViaBothPaths(
    t,
    "check-csp-scripts.mjs",
    "<style>a{}</style>"
  );
  for (const { status, stderr } of results) {
    assert.equal(status, 1);
    assert.match(stderr, /style/);
  }
});

const runWithDistHeaders = (t, mutate) =>
  runViaBothPaths(t, "check-csp-scripts.mjs", "<p>x</p>", (dist) =>
    mutate?.(join(dist, "_headers"))
  );

test("dist/_headers が正常なコピーなら通る (#392)", (t) => {
  for (const { status, stderr } of runWithDistHeaders(t)) {
    assert.equal(status, 0, stderr);
  }
});

test("dist/_headers の欠落は失敗する (#392)", (t) => {
  for (const { status, stderr } of runWithDistHeaders(t, rmSync)) {
    assert.equal(status, 1);
    assert.match(stderr, /dist\/_headers: ファイルがありません/);
  }
});

test("dist/_headers の CSP の欠落は失敗する (#392)", (t) => {
  const dropCsp = (path) =>
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(/^.*Content-Security-Policy.*$/gm, "")
    );
  for (const { status, stderr } of runWithDistHeaders(t, dropCsp)) {
    assert.equal(status, 1);
    assert.match(stderr, /dist\/_headers: Content-Security-Policy/);
  }
});

const headersText = () =>
  readFileSync(new URL("../public/_headers", import.meta.url), "utf8");

test("現行の public/_headers の CSP 以外のヘッダーは通る (#402)", () => {
  assert.deepEqual(checkHeaders(headersText()), []);
});

test("CSP 以外のヘッダー・キャッシュ設定の削除と緩和を拒否する (#402)", () => {
  const base = headersText();
  const cases = [
    [/^.*X-Frame-Options.*$/m, ""],
    [/X-Frame-Options: DENY/, "X-Frame-Options: SAMEORIGIN"],
    [/^.*X-Content-Type-Options.*$/m, ""],
    [/^.*Referrer-Policy.*$/m, ""],
    [/^.*Permissions-Policy.*$/m, ""],
    [/^.*Strict-Transport-Security.*$/m, ""],
    [/max-age=63072000/, "max-age=3600"],
    [/, immutable/, ""],
    [/max-age=31536000/, "max-age=60"],
    [/^\/_astro\/\*\n.*$/m, ""],
  ];
  for (const [from, to] of cases) {
    assert.ok(base.match(from), `前提: ${from}`);
    assert.equal(
      checkHeaders(base.replace(from, to)).length,
      1,
      `${from} -> ${to}`
    );
  }
});

test("重複ヘッダー・不正な max-age・引用文字列内の immutable を拒否する (#402)", () => {
  const base = headersText();
  const cases = [
    [
      /( {2}Strict-Transport-Security: .*)/,
      "$1\n  Strict-Transport-Security: max-age=0",
    ],
    [/max-age=63072000/, "max-age=63072000s"],
    [/max-age=63072000/, "max-age=0, max-age=63072000"],
    [
      /public, max-age=31536000, immutable/,
      'public, max-age=31536000, extension="x, immutable, y"',
    ],
  ];
  for (const [from, to] of cases) {
    assert.ok(base.match(from), `前提: ${from}`);
    assert.ok(
      checkHeaders(base.replace(from, to)).length >= 1,
      `${from} -> ${to}`
    );
  }
});

test("Referrer-Policy / Permissions-Policy / HSTS の値の緩和を拒否する (#558)", () => {
  const base = headersText();
  const referrer = /strict-origin-when-cross-origin/;
  const cases = [
    [referrer, "unsafe-url"],
    [referrer, "no-referrer-when-downgrade"],
    [referrer, "no-referrer, unsafe-url"],
    [/camera=\(\)/, "camera=*"],
    [/camera=\(\)/, "camera=(self)"],
    [/geolocation=\(\), /, ""],
    [/microphone=\(\)/, "Microphone=()"],
    [/camera=\(\)/, "camera=(), camera=*"],
    [/camera=\(\)/, "camera=(),"],
    [/; includeSubDomains/, ""],
    [/; preload/, ""],
    [/; preload/, "; preload-x"],
  ];
  for (const [from, to] of cases) {
    assert.ok(base.match(from), `前提: ${from}`);
    assert.equal(
      checkHeaders(base.replace(from, to)).length,
      1,
      `${from} -> ${to}`
    );
  }
});

test("より厳しい値と無関係な機能の追加は通る (#558)", () => {
  const base = headersText();
  const cases = [
    ["strict-origin-when-cross-origin", "no-referrer"],
    ["strict-origin-when-cross-origin", "same-origin"],
    ["strict-origin-when-cross-origin", "strict-origin"],
    ["camera=()", "camera=(), fullscreen=(self)"],
  ];
  for (const [from, to] of cases) {
    assert.ok(base.includes(from), `前提: ${from}`);
    assert.deepEqual(
      checkHeaders(base.replace(from, to)),
      [],
      `${from} -> ${to}`
    );
  }
});

test("限定パスのセキュリティヘッダーは /* の代わりにならない (#402)", () => {
  // /* と /_astro/* の欠落 6 件 + 限定パスでの再設定 2 件 (#501)。
  assert.equal(
    checkHeaders(
      "/private/*\n  X-Frame-Options: DENY\n  X-Content-Type-Options: nosniff\n"
    ).length,
    8
  );
});

test("ヘッダー解除行と /* 以外での保護ヘッダー再設定を拒否する (#501)", () => {
  const cases = [
    [
      "/privacy/*\n  ! Content-Security-Policy\n  ! X-Frame-Options\n  ! Strict-Transport-Security\n",
      3,
    ],
    ["/*\n  ! Content-Security-Policy\n", 1],
    ["/privacy/*\n  X-Frame-Options: SAMEORIGIN\n", 1],
    ["/_astro/*\n  ! Cache-Control\n", 1],
    // Cloudflare はインデントを見ないので、行頭の解除行も有効。
    ["/privacy/*\n! x-content-type-options\n", 1],
    // インデントされたパス行も新しいブロックになる。
    ["  /privacy/*\n  Referrer-Policy: unsafe-url\n", 1],
    ["https://example.com/*\n  Permissions-Policy: camera=*\n", 1],
  ];
  for (const [appended, count] of cases) {
    const violations = checkHeaders(`${headersText()}\n${appended}`);
    assert.equal(violations.length, count, `${appended}: ${violations}`);
  }
});

test("dist/_headers のセキュリティヘッダー欠落は失敗する (#402)", (t) => {
  const dropHsts = (path) =>
    writeFileSync(
      path,
      readFileSync(path, "utf8").replace(
        /^.*Strict-Transport-Security.*$/gm,
        ""
      )
    );
  for (const { status, stderr } of runWithDistHeaders(t, dropHsts)) {
    assert.equal(status, 1);
    assert.match(stderr, /dist\/_headers: .*Strict-Transport-Security/);
  }
});

const headersCsp = () =>
  extractCsp(
    readFileSync(new URL("../public/_headers", import.meta.url), "utf8")
  );

test("現行の public/_headers の CSP は通る (#219)", () => {
  assert.deepEqual(checkCspPolicy(headersCsp()), []);
});

test("CSP の緩和・削除を拒否する (#219)", () => {
  const base = headersCsp();
  assert.equal(
    checkCspPolicy(
      base.replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
    ).length,
    1
  );
  assert.equal(
    checkCspPolicy(
      base.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'")
    ).length,
    1
  );
  assert.equal(
    checkCspPolicy(
      base.replace(
        "script-src 'self'",
        "script-src https://cdn.example.invalid"
      )
    ).length,
    1
  );
  assert.equal(
    checkCspPolicy(base.replace("style-src 'self'; ", "")).length,
    1
  );
  assert.equal(checkCspPolicy(null).length, 1);
  // script-src / style-src に加え、img-src 等 6 ディレクティブの欠落 (#254)
  assert.equal(checkCspPolicy("default-src 'self'").length, 8);
});

test("要素 / 属性専用ディレクティブによる許可元の変更を拒否する (#221)", () => {
  const base = headersCsp();
  for (const name of [
    "script-src-elem",
    "style-src-elem",
    "script-src-attr",
    "style-src-attr",
  ]) {
    for (const value of [
      "*",
      "https://cdn.example.invalid",
      "'unsafe-inline'",
    ]) {
      assert.equal(
        checkCspPolicy(`${base}; ${name} ${value}`).length,
        1,
        `${name} ${value}`
      );
    }
    assert.deepEqual(checkCspPolicy(`${base}; ${name} 'self'`), []);
    // 要素専用の none は HTML 検査と矛盾するので拒否、属性専用は許可 (#223)
    assert.equal(
      checkCspPolicy(`${base}; ${name} 'none'`).length,
      name.endsWith("-elem") ? 1 : 0,
      `${name} 'none'`
    );
  }
});

test("default-src を上書きする取得系ディレクティブの緩和を拒否する (#557)", () => {
  const base = headersCsp();
  for (const name of [
    "child-src",
    "font-src",
    "frame-src",
    "manifest-src",
    "media-src",
    "worker-src",
  ]) {
    for (const value of ["*", "https://example.com", "'self' data:"]) {
      assert.equal(
        checkCspPolicy(`${base}; ${name} ${value}`).length,
        1,
        `${name} ${value}`
      );
    }
    for (const value of ["'self'", "'none'"]) {
      assert.deepEqual(checkCspPolicy(`${base}; ${name} ${value}`), []);
    }
  }
});

test("検査が扱わないディレクティブを拒否する (#557)", () => {
  const base = headersCsp();
  for (const part of ["prefetch-src *", "x-unknown-src 'self'"]) {
    assert.equal(checkCspPolicy(`${base}; ${part}`).length, 1, part);
  }
});

test("_headers から CSP 行を抽出する (#219)", () => {
  assert.equal(
    extractCsp("/*\n  Content-Security-Policy: script-src 'self'\n"),
    "script-src 'self'"
  );
  assert.equal(extractCsp("/*\n  X-Frame-Options: DENY\n"), null);
});

const GOOD = "script-src 'self'; style-src 'self'";

test("限定パスだけの CSP は全体ポリシー欠落として拒否する (#229)", () => {
  const csp = extractCsp(`/private/*\n  Content-Security-Policy: ${GOOD}\n`);
  assert.equal(csp, null);
  assert.equal(checkCspPolicy(csp).length, 1);
});

test("限定パスの後の /* の CSP を検証する (#229)", () => {
  const csp = extractCsp(
    `/private/*\n  Content-Security-Policy: ${GOOD}\n\n/*\n  Content-Security-Policy: script-src *; style-src *\n`
  );
  assert.equal(csp, "script-src *; style-src *");
  // script-src / style-src の緩和 2 件 + 未定義の 7 ディレクティブ (#254)
  assert.equal(checkCspPolicy(csp).length, 9);
});

test("/* より前の限定パスがあっても /* の CSP を取り出す (#229)", () => {
  assert.equal(
    extractCsp(
      `/a/*\n  X-Foo: 1\n/*\n  Content-Security-Policy: ${GOOD}\n/b/*\n  Content-Security-Policy: x\n`
    ),
    GOOD
  );
});

const SITE = "https://ramentimer.keroway.com";
const page = (body) =>
  `<!doctype html><html lang="ja"><body>${body}</body></html>`;

test("site origin を astro.config.mjs から取得する", () => {
  assert.equal(readSiteOrigin(), SITE);
});

test("スクリプトなしは通る", () => {
  assert.deepEqual(findViolations(page("<main></main>"), SITE), []);
});

test("インラインスクリプトを拒否する", () => {
  const html = page("<script>document.title = 'changed'</script>");
  assert.equal(findViolations(html, SITE).length, 1);
});

test("別オリジンの src を拒否する", () => {
  const html = page('<script src="https://example.invalid/app.js"></script>');
  assert.equal(findViolations(html, SITE).length, 1);
});

test("プロトコル相対 URL の別オリジンを拒否する", () => {
  const html = page('<script src="//example.invalid/app.js"></script>');
  assert.equal(findViolations(html, SITE).length, 1);
});

test("文字参照で書かれた別オリジンの src を拒否する (#137)", () => {
  for (const src of [
    "&#47;&#47;example.invalid/app.js",
    "&#x2F;&#x2f;example.invalid/app.js",
    "&sol;&sol;example.invalid/app.js",
    "https&colon;//example.invalid/app.js",
  ]) {
    const html = page(`<script src="${src}"></script>`);
    assert.equal(findViolations(html, SITE).length, 1, src);
  }
});

test("文字参照で書かれた同一オリジンの src は通る (#137)", () => {
  const html = page('<script src="&#47;_astro/app.js"></script>');
  assert.deepEqual(findViolations(html, SITE), []);
});

test("文字参照で書かれた type のデータブロックは通る (#137)", () => {
  const html = page('<script type="application&sol;ld+json">{"a":1}</script>');
  assert.deepEqual(findViolations(html, SITE), []);
});

test("同一オリジンの外部ファイルは通る", () => {
  const html = page(
    `<script src="/_astro/app.js"></script><script type="module" src="${SITE}/a.js"></script>`
  );
  assert.deepEqual(findViolations(html, SITE), []);
});

test("実行されないデータブロックは通る", () => {
  const html = page('<script type="application/ld+json">{"a":1}</script>');
  assert.deepEqual(findViolations(html, SITE), []);
});

test("別属性の引用符内の偽 src に惑わされず別オリジンを拒否する (#139)", () => {
  const html = page(
    '<script data-note=" src=/_astro/safe.js" src="https://example.invalid/app.js"></script>'
  );
  assert.equal(findViolations(html, SITE).length, 1);
});

test("別属性の引用符内の偽 type に惑わされずインラインを拒否する (#139)", () => {
  const html = page(
    '<script data-note=" type=application/json">alert(1)</script>'
  );
  assert.equal(findViolations(html, SITE).length, 1);
});

test("属性順序が違っても src と type を正しく読む (#139)", () => {
  const html = page(
    `<script src="/_astro/a.js" data-x="y" type="module"></script><script data-x='>' type="application/ld+json">{}</script>`
  );
  assert.deepEqual(findViolations(html, SITE), []);
});

test("HTML コメント内の script は対象外 (#144)", () => {
  const html = page(`<!-- <script>alert(1)</script> -->`);
  assert.deepEqual(findViolations(html, SITE), []);
});

test("コメント終了後の本物の script は検出する (#144)", () => {
  const html = page(`<!-- <script>a()</script> --><script>alert(1)</script>`);
  assert.equal(findViolations(html, SITE).length, 1);
});

test("script 本文中の <!-- でコメント扱いにならず後続を検出する (#144)", () => {
  const html = page(
    `<script type="module" src="/_astro/a.js"></script><script>var a = "<!--";</script><script>b()</script>`
  );
  assert.equal(findViolations(html, SITE).length, 2);
});

test("空コメントと閉じていないコメントを仕様どおり扱う (#144)", () => {
  assert.equal(
    findViolations(page(`<!--><script>a()</script>`), SITE).length,
    1
  );
  assert.equal(
    findViolations(page(`<!---><script>a()</script>`), SITE).length,
    1
  );
  assert.deepEqual(findViolations(page(`<!-- <script>a()</script>`), SITE), []);
});

test("textarea・title 内の script 文字列は対象外で、終了後の本物は検出する (#153)", () => {
  assert.deepEqual(
    findViolations(
      page(`<textarea aria-label=example><script>alert(1)</script></textarea>`),
      SITE
    ),
    []
  );
  assert.deepEqual(
    findViolations(
      page(`<title>Example <script>alert(1)</script></title>`),
      SITE
    ),
    []
  );
  assert.equal(
    findViolations(
      page(`<textarea><script>a()</script></textarea><script>b()</script>`),
      SITE
    ).length,
    1
  );
  assert.equal(
    findViolations(page(`<title>t</title><script>b()</script>`), SITE).length,
    1
  );
});

test("textarea・title は開始した要素と同名の終了タグまで読み飛ばす (#158)", () => {
  assert.deepEqual(
    findViolations(
      page(`<textarea></title><script>alert(1)</script></textarea>`),
      SITE
    ),
    []
  );
  assert.deepEqual(
    findViolations(
      page(`<title></textarea><script>alert(1)</script></title>`),
      SITE
    ),
    []
  );
  assert.equal(
    findViolations(
      page(
        `<textarea></title><script>a()</script></textarea><script>b()</script>`
      ),
      SITE
    ).length,
    1
  );
});

test("style 内の script 文字列は対象外で、終了後の本物は検出する (#187)", () => {
  // style 要素自体は #211 で違反になるため、スクリプト検出の数だけを確認する。
  assert.equal(
    findViolations(page(`<style>/* <script>alert(1)</script> */</style>`), SITE)
      .length,
    1
  );
  assert.equal(
    findViolations(
      page(`<style>/* <script>a()</script> */</style><script>b()</script>`),
      SITE
    ).length,
    2
  );
});

test("インライン style 要素を拒否する (#211)", () => {
  assert.equal(
    findViolations(
      `<!doctype html><html lang="ja"><head><style>body { display: none; }</style></head><body></body></html>`,
      SITE
    ).length,
    1
  );
  assert.equal(
    findViolations(page('<style media="print">a{}</style>'), SITE).length,
    1
  );
});

test("別オリジン・プロトコル相対の stylesheet 参照を拒否する (#215)", () => {
  for (const html of [
    '<link rel="stylesheet" href="https://example.invalid/style.css">',
    '<link rel="stylesheet" href="//example.invalid/style.css">',
    '<link href="https://example.invalid/style.css" rel="preload STYLESHEET">',
    '<link rel="stylesheet" href="https&colon;//example.invalid/style.css">',
  ]) {
    assert.equal(findViolations(page(html), SITE).length, 1, html);
  }
});

test("同一オリジンの stylesheet 参照と非 stylesheet の link は通る (#215)", () => {
  for (const html of [
    '<link rel="stylesheet" href="/styles.css">',
    '<link rel="stylesheet" href="styles.css">',
    `<link rel="stylesheet" href="${SITE}/styles.css">`,
    '<link rel="icon" href="/favicon.svg">',
    '<link rel="canonical" href="https://example.invalid/">',
    '<link rel="alternate" href="https://example.invalid/feed.xml">',
  ]) {
    assert.deepEqual(findViolations(page(html), SITE), [], html);
  }
});

test("script / stylesheet 以外の別オリジン参照を拒否する (#254)", () => {
  for (const html of [
    '<img src="https://example.invalid/a.png">',
    '<img src="//example.invalid/a.png">',
    '<img src="/a.png" srcset="/a.png 1x, https://example.invalid/b.png 2x">',
    '<picture><source srcset="https://example.invalid/a.webp"></picture>',
    '<img srcset="/a.png 1x,//example.invalid/b.png 2x">',
    '<img srcset="/a.png 100w,https://example.invalid/b.png 200w">',
    '<img srcset="//example.invalid/a.png,/b.png 2x">',
    '<link rel="preload" as="image" href="/a.png" imagesrcset="https://example.invalid/a.png 1x">',
    '<link rel="preload" as="image" imagesrcset="/a.png 1x,//example.invalid/b.png 2x">',
    '<iframe src="https://example.invalid/"></iframe>',
    '<embed src="https://example.invalid/a.swf">',
    '<object data="https://example.invalid/a.swf"></object>',
    '<form action="https://example.invalid/post"></form>',
    '<form action="javascript:alert(1)"></form>',
    '<button formaction="https://example.invalid/post">x</button>',
    '<base href="https://example.invalid/">',
    '<video src="https://example.invalid/a.mp4"></video>',
    '<link rel="icon" href="https://example.invalid/favicon.svg">',
    '<link rel="preload" href="https://example.invalid/a.woff2" as="font">',
    '<link rel="preconnect" href="https://example.invalid">',
    '<link rel="manifest" href="https://example.invalid/m.json">',
    '<iframe src="data:text/html,x"></iframe>',
    '<img src="https&colon;//example.invalid/a.png">',
  ]) {
    assert.equal(findViolations(page(html), SITE).length, 1, html);
  }
});

test("同一オリジン・data: 画像の参照と template / コメント内は通る (#254)", () => {
  for (const html of [
    '<img src="/a.png" alt="">',
    '<img src="a.png" srcset="/a.png 1x, /b.png 2x" alt="">',
    `<img src="${SITE}/a.png" alt="">`,
    '<img src="data:image/png;base64,AAAA" alt="">',
    '<img srcset="/a.png 1x,/b.png 2x" alt="">',
    '<img srcset="data:image/svg+xml,%3Csvg%3E 1x, /b.png 2x" alt="">',
    '<link rel="preload" as="image" imagesrcset="/a.png 1x, /b.png 2x">',
    '<link rel="icon" href="data:image/svg+xml,x">',
    '<form action="/search" method="get"></form>',
    '<form method="post"></form>',
    '<base href="/">',
    '<iframe src="/embed/"></iframe>',
    '<template><img src="https://example.invalid/a.png"></template>',
    '<!-- <img src="https://example.invalid/a.png"> -->',
    "<p>img src=https://example.invalid/a.png の説明</p>",
  ]) {
    assert.deepEqual(findViolations(page(html), SITE), [], html);
  }
});

test("SVG の image / feImage の別オリジン参照を拒否する (#552)", () => {
  for (const html of [
    '<svg><image href="https://example.invalid/a.png"/></svg>',
    '<svg><image xlink:href="//example.invalid/a.png" /></svg>',
    '<svg><filter><feImage href="https://example.invalid/a.png"/></filter></svg>',
    '<svg><filter><feImage xlink:href="https://example.invalid/a.png"/></filter></svg>',
  ]) {
    assert.equal(findViolations(page(html), SITE).length, 1, html);
  }
});

test("SVG の image / feImage の同一オリジン・data:・文書内参照は通る (#552)", () => {
  for (const html of [
    '<svg><image href="/a.png"/></svg>',
    '<svg><image xlink:href="data:image/png;base64,AAAA"/></svg>',
    `<svg><filter><feImage href="${SITE}/a.png"/></filter></svg>`,
    '<svg><filter><feImage xlink:href="#shape"/></filter></svg>',
  ]) {
    assert.deepEqual(findViolations(page(html), SITE), [], html);
  }
});

test("img-src 等の緩和・削除を拒否する (#254)", () => {
  const base = headersCsp();
  for (const [from, to] of [
    ["img-src 'self' data:", "img-src 'self' data: https://example.invalid"],
    ["img-src 'self' data:", "img-src *"],
    ["connect-src 'self'", "connect-src *"],
    ["object-src 'none'", "object-src 'self'"],
    ["frame-ancestors 'none'", "frame-ancestors *"],
    ["base-uri 'self'", "base-uri *"],
    ["form-action 'self'", "form-action *"],
    ["default-src 'self'", "default-src *"],
    ["form-action 'self'", ""],
    ["img-src 'self' data:", ""],
  ]) {
    assert.ok(base.includes(from), from);
    assert.equal(checkCspPolicy(base.replace(from, to)).length, 1, `${to}`);
  }
});

test("インラインイベントハンドラー属性を拒否する (#211)", () => {
  for (const html of [
    '<button type="button" onclick="alert(1)">Example</button>',
    "<img src=a.png onerror=alert(1)>",
    '<a href="/" ONFOCUS="x()">Example</a>',
    '<textarea onfocus="x()"></textarea>',
  ]) {
    assert.equal(findViolations(page(html), SITE).length, 1, html);
  }
});

test("インライン style 属性を拒否する (#217)", () => {
  for (const html of [
    '<main style="display: none;">Example</main>',
    "<p STYLE=color:red>Example</p>",
    '<textarea style="x"></textarea>',
    '<svg style="fill:red"><path d="M0 0"/></svg>',
  ]) {
    assert.equal(findViolations(page(html), SITE).length, 1, html);
  }
});

test("style 属性の説明文・類似属性・コメント・template 内は誤検知しない (#217)", () => {
  for (const html of [
    '<main data-style="x" class="style">Example</main>',
    '<a href="/?x=style=1" title="style=color:red">Example</a>',
    "<p>style=&quot;color:red&quot; の説明</p>",
    '<!-- <b style="x"> -->',
    '<template><b style="x"></b></template>',
  ]) {
    assert.deepEqual(findViolations(page(html), SITE), [], html);
  }
});

test("外部 CSS・data 属性・テキスト・コメント・template 内は誤検知しない (#211)", () => {
  for (const html of [
    '<link rel="stylesheet" href="/styles.css"><main data-onclick="x" class="onclick">Example</main>',
    "<p>onclick=&quot;alert(1)&quot; と &lt;style&gt; の説明</p>",
    '<!-- <style>a{}</style> <b onclick="x()"> -->',
    '<template><style>a{}</style><b onclick="x()"></b></template>',
    '<a href="/?x=onclick=1" title="onclick=alert(1)">Example</a>',
  ]) {
    assert.deepEqual(findViolations(page(html), SITE), [], html);
  }
});

test("通常要素の属性値内の script 文字列は対象外で、終了後の本物は検出する (#167)", () => {
  assert.deepEqual(
    findViolations(
      page(`<div data-example="<script>alert(1)</script>">Example</div>`),
      SITE
    ),
    []
  );
  assert.deepEqual(
    findViolations(
      page(`<div data-example='<script>alert(1)</script>'>Example</div>`),
      SITE
    ),
    []
  );
  assert.equal(
    findViolations(
      page(
        `<div data-example="<script>a()</script>">Example</div><script>b()</script>`
      ),
      SITE
    ).length,
    1
  );
});

test("JavaScript の互換 MIME type のインラインと別オリジン src を拒否する (#147)", () => {
  for (const type of [
    "text/javascript1.5",
    "application/x-javascript",
    "text/jscript",
    "text/livescript",
    "application/x-ecmascript",
    "TEXT/X-JAVASCRIPT",
  ]) {
    assert.equal(
      findViolations(page(`<script type="${type}">a()</script>`), SITE).length,
      1,
      `${type} inline`
    );
    assert.equal(
      findViolations(
        page(
          `<script type="${type}" src="https://example.invalid/a.js"></script>`
        ),
        SITE
      ).length,
      1,
      `${type} src`
    );
  }
});

test("textarea・title・style・script の接頭辞を持つ別要素は通常要素として扱い、後続 script を検出する (#193)", () => {
  for (const name of [
    "textarea-example",
    "title-example",
    "style-example",
    "script-example",
  ]) {
    assert.equal(
      findViolations(page(`<${name}></${name}><script>alert(1)</script>`), SITE)
        .length,
      1,
      name
    );
  }
});

test("互換 MIME type でも同一オリジン src とデータブロックは通る (#147)", () => {
  const html = page(
    '<script type="text/javascript1.5" src="/_astro/a.js"></script><script type="application/json">{}</script>'
  );
  assert.deepEqual(findViolations(html, SITE), []);
});

test("template 内の script は対象外で、終了後の本物は検出する (#207)", () => {
  assert.deepEqual(
    findViolations(
      page("<template><script>alert(1)</script></template>"),
      SITE
    ),
    []
  );
  assert.deepEqual(
    findViolations(
      page(
        '<template><script src="https://example.invalid/a.js"></script></template>'
      ),
      SITE
    ),
    []
  );
  assert.equal(
    findViolations(
      page(
        "<template><script>alert(1)</script></template><script>alert(2)</script>"
      ),
      SITE
    ).length,
    1
  );
});

test("入れ子の template は対応する終了タグまで読み飛ばす (#207)", () => {
  assert.deepEqual(
    findViolations(
      page(
        "<template><template><script>a()</script></template><script>b()</script></template>"
      ),
      SITE
    ),
    []
  );
  assert.equal(
    findViolations(
      page("<template><template></template></template><script>c()</script>"),
      SITE
    ).length,
    1
  );
  assert.equal(
    findViolations(
      page("<template-example></template-example><script>d()</script>"),
      SITE
    ).length,
    1
  );
});

test("a / area の javascript: URL を拒否する (#243)", () => {
  for (const href of [
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "  javascript:alert(1)",
    "java&Tab;script:alert(1)",
    "javascript&colon;alert(1)",
    "&#106;avascript:alert(1)",
  ]) {
    assert.equal(
      findViolations(page(`<a href="${href}">x</a>`), SITE).length,
      1,
      href
    );
  }
  assert.equal(
    findViolations(page('<area href="javascript:void(0)">'), SITE).length,
    1
  );
});

test("通常の https / 相対 / mailto リンクと template 内は通る (#243)", () => {
  for (const html of [
    '<a href="https://example.com/">x</a>',
    '<a href="/privacy/">x</a>',
    '<a href="#top">x</a>',
    '<a href="mailto:support@example.com">x</a>',
    '<a href="/javascript:foo">x</a>',
    "<p>javascript:alert(1) の説明</p>",
    '<template><a href="javascript:x()">x</a></template>',
  ]) {
    assert.deepEqual(findViolations(page(html), SITE), [], html);
  }
});

// dist/ の代わりに scripts/ を置き場にして、実在する同一オリジンの参照先を用意する。
const cssViolations = (css) =>
  findCssViolations(
    css,
    SITE,
    fileURLToPath(new URL(".", import.meta.url)),
    "_astro/a.css"
  );
const EXISTING = "/entrypoint-fixture.mjs";

test("CSS の別オリジン参照を拒否する (#559)", () => {
  for (const css of [
    "a{background:url(https://example.com/a.png)}",
    'a{background:URL( "//example.com/a.png" )}',
    "a{background:u\\72l(https://example.com/a.png)}",
    "a{background:/* x */url('https://example.com/a.png')}",
    '@import "https://example.com/a.css";',
    "@import url(https://example.com/a.css);",
    '@\\69mport/**/"https://example.com/a.css";',
    'a{background:image-set("https://example.com/a.png" 1x)}',
    'a{background:-webkit-image-set("https://example.com/a.png" 1x)}',
    "@font-face{font-family:x;src:url(data:font/woff2;base64,AA)}",
    '@media print{@font-face{src:url("data:font/woff2;base64,AA")}}',
    '@import "data:text/css,a{}";',
  ]) {
    assert.equal(cssViolations(css).length, 1, css);
  }
});

test("CSS の同一オリジンの参照切れを拒否する (#559)", () => {
  for (const css of [
    "a{background:url(/missing.png)}",
    "a{background:url(missing.png)}",
    '@import "/missing.css";',
    "a{background:url(/)}",
    "a{background:url(/%zz)}",
    'a{background:url("")}',
  ]) {
    assert.equal(cssViolations(css).length, 1, css);
  }
});

test("CSS の解釈できない参照の書き方を拒否する (#559)", () => {
  for (const css of [
    "a{background:url(https\\3a //example.com/a.png)}",
    'a{background:url("https:\\2f\\2f example.com/a.png")}',
    "a{background:url(a b.png)}",
    "a{background:url(/*x*/a.png)}",
    "a{background:url(a.png",
    'a{content:"abc\n}',
    "@import foo;",
    "a{background:image-set(var(--x) 1x)}",
  ]) {
    assert.notDeepEqual(cssViolations(css), [], css);
  }
});

test("CSS の実在する参照・data: 画像・コメントと文字列内の記述は通る (#559)", () => {
  for (const css of [
    `a{background:url(${EXISTING})}`,
    `a{background:url(".${EXISTING.replace("/", "/../")}?v=1#x")}`,
    `@import "${EXISTING}";`,
    "a{background:url(data:image/png;base64,AA)}",
    'a{background:url("data:image/svg+xml,<svg xmlns=%27x%27/>")}',
    "a{filter:url(#f)}",
    "/* url(https://example.com/a.png) */a{}",
    'a::after{content:"url(https://example.com/a.png) @import"}',
    '.a\\:b{content:"\\201C";font-family:"x y"}',
    "a{width:calc(1px + var(--x))}",
  ]) {
    assert.deepEqual(cssViolations(css), [], css);
  }
});

test("dist/ 配下の CSS を検査して失敗させる (#559)", (t) => {
  const results = runViaBothPaths(
    t,
    "check-csp-scripts.mjs",
    "<p>x</p>",
    (dist) => {
      mkdirSync(join(dist, "_astro"));
      writeFileSync(
        join(dist, "_astro", "a.css"),
        "body{background-image:url(https://example.com/a.png)}"
      );
    }
  );
  for (const { status, stderr } of results) {
    assert.equal(status, 1);
    assert.match(stderr, /a\.css: 別オリジンの url\(\)/);
  }
});
