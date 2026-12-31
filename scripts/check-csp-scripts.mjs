#!/usr/bin/env node
// dist/**/*.html の <script> が public/_headers の CSP (script-src 'self') に
// 違反しないことを検証する (#130)。あわせて _headers 自体の script-src / style-src が
// 'self' のみであることも検証する (#219)。html-validate は HTML の整合性しか見ないため、
// インラインスクリプトや別オリジンの src を追加しても a11y 検査が通ってしまう。
// 許可: 同一オリジンの src 付き script / 実行されないデータブロック (type が JS 以外)。
// CSP の script-src を変更する場合は、この検査も合わせて更新する。

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DIST = join(ROOT, "dist");
// HTML Standard の「JavaScript MIME type essence match」に列挙された互換 type (#147)。
// ここに無い type は実行されないデータブロックとして扱う。
const JS_TYPES = new Set([
  "",
  "module",
  "application/ecmascript",
  "application/javascript",
  "application/x-ecmascript",
  "application/x-javascript",
  "text/ecmascript",
  "text/javascript",
  "text/javascript1.0",
  "text/javascript1.1",
  "text/javascript1.2",
  "text/javascript1.3",
  "text/javascript1.4",
  "text/javascript1.5",
  "text/jscript",
  "text/livescript",
  "text/x-ecmascript",
  "text/x-javascript",
]);

export function readSiteOrigin() {
  const config = readFileSync(join(ROOT, "astro.config.mjs"), "utf8");
  const match = /\bsite:\s*["']([^"']+)["']/.exec(config);
  if (!match) throw new Error("astro.config.mjs の site を取得できません");
  return new URL(match[1]).origin;
}

// Cloudflare の parser はインデントに関係なく、trim 後が "/" か "scheme://" で始まる行を
// パス行として扱う (#501)。
const PATH_LINE = /^(\/|[^\s]+:\/\/)/;

// public/_headers の、全ページに適用される /* ブロックの Content-Security-Policy 行を
// 取り出す (#219, #229)。無ければ null。限定パス (/private/* 等) の CSP は全ページを
// 保護しないので対象外。限定パス側の解除行 (! 名前) や再設定は /* のポリシーを
// 壊せるので、checkHeaders が違反にする (#501)。/* 内に複数あれば最初の行。
export function extractCsp(headersText) {
  let path = null;
  for (const raw of headersText.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (PATH_LINE.test(line)) {
      path = line;
      continue;
    }
    if (path !== "/*") continue;
    const m = /^content-security-policy\s*:\s*(.*)$/i.exec(line);
    if (m) return m[1].trim();
  }
  return null;
}

// _headers をパスごとのヘッダー表 (名前は小文字、値は出現順) に分解する (#402)。
// 解除行 (! 名前) はパスと名前の組で unsets に集める (#501)。
function parseHeaderBlocks(headersText) {
  const blocks = new Map();
  const unsets = [];
  let path = null;
  for (const raw of headersText.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (PATH_LINE.test(line)) {
      path = line;
      if (!blocks.has(path)) blocks.set(path, new Map());
      continue;
    }
    if (path === null) continue;
    if (line.startsWith("!") && !line.includes(":")) {
      unsets.push([path, line.slice(1).trim().toLowerCase()]);
      continue;
    }
    const m = /^([^:\s]+)\s*:\s*(.*)$/.exec(line);
    if (!m) continue;
    const name = m[1].toLowerCase();
    const current = blocks.get(path);
    current.set(name, [...(current.get(name) ?? []), m[2].trim()]);
  }
  return { blocks, unsets };
}

// /* で配る保護ヘッダー。どのパスでも解除を許さず、/* 以外での再設定も許さない (#501)。
const PROTECTED_HEADERS = [
  "Content-Security-Policy",
  "X-Frame-Options",
  "X-Content-Type-Options",
  "Referrer-Policy",
  "Permissions-Policy",
  "Strict-Transport-Security",
];

// Cache-Control / HSTS の値をカンマ区切りのディレクティブに分解する。引用文字列内の
// カンマは区切りにしない (extension="x, immutable" を immutable と誤認しない)。
// Cache-Control は "," 区切り、Strict-Transport-Security は ";" 区切り (RFC 6797)。
function parseDirectives(value, sep = ",") {
  const directives = [];
  let buf = "";
  let quoted = false;
  for (const ch of `${value ?? ""}${sep}`) {
    if (ch === '"') quoted = !quoted;
    if (ch === sep && !quoted) {
      const [name, ...rest] = buf.split("=");
      if (name.trim() !== "")
        directives.push([name.trim().toLowerCase(), rest.join("=").trim()]);
      buf = "";
    } else buf += ch;
  }
  return directives;
}

// max-age は数字のみの値を要求する (63072000s のような不正値は無視されるため)。
function maxAgeOf(value, sep = ",") {
  const found = parseDirectives(value, sep).find(
    ([name]) => name === "max-age"
  );
  return found && /^\d+$/.test(found[1]) ? Number(found[1]) : null;
}

// 現行値か、それより送る情報が少ない値だけを許可する (#558)。
const REFERRER_POLICIES = [
  "strict-origin-when-cross-origin",
  "no-referrer",
  "same-origin",
  "strict-origin",
];
const DISABLED_FEATURES = ["geolocation", "microphone", "camera"];

// Permissions-Policy は Structured Fields の辞書 (RFC 8941) で、構文エラーが
// 1 つでもあるとヘッダー全体が無視される。解釈できないメンバーは失敗させる。
// 同じキーは後勝ちのため、対象機能はすべての出現が () であることを要求する。
function disablesFeatures(value) {
  const members = (value ?? "").split(",").map((member) => member.trim());
  const syntax =
    /^[a-z*][a-z0-9_.*-]*=(\*|self|\( *((self|"[^"]*")( +(self|"[^"]*"))*)? *\))$/;
  if (!members.every((member) => syntax.test(member))) return false;
  return DISABLED_FEATURES.every((feature) => {
    const found = members.filter((member) => member.startsWith(`${feature}=`));
    return (
      found.length > 0 && found.every((member) => member === `${feature}=()`)
    );
  });
}

// CSP 以外のセキュリティヘッダーとキャッシュ設定の欠落・緩和を検出する (#402)。
export function checkHeaders(headersText) {
  const { blocks, unsets } = parseHeaderBlocks(headersText);
  const violations = [];
  for (const name of PROTECTED_HEADERS) {
    const key = name.toLowerCase();
    for (const [path, unset] of unsets) {
      if (unset === key) violations.push(`${path} で ${name} を解除しています`);
    }
    for (const [path, headers] of blocks) {
      if (path !== "/*" && headers.has(key))
        violations.push(`${path} で ${name} を再設定しています`);
    }
  }
  if (
    unsets.some(
      ([path, name]) => path === "/_astro/*" && name === "cache-control"
    )
  )
    violations.push("/_astro/* で Cache-Control を解除しています");
  // Cloudflare Pages は同名ヘッダーの重複値をカンマで結合するため、重複は検査対象の
  // ヘッダーを壊しうる。重複したら値を採用せず違反として報告する。
  const get = (path, name) => {
    const values = blocks.get(path)?.get(name.toLowerCase());
    if (values && values.length > 1) {
      violations.push(`${path} の ${name} が重複しています`);
      return undefined;
    }
    return values?.[0];
  };
  const YEAR = 31536000;

  if (get("/*", "X-Frame-Options")?.toUpperCase() !== "DENY")
    violations.push("/* の X-Frame-Options は DENY が必要です");
  if (get("/*", "X-Content-Type-Options")?.toLowerCase() !== "nosniff")
    violations.push("/* の X-Content-Type-Options は nosniff が必要です");
  if (!REFERRER_POLICIES.includes(get("/*", "Referrer-Policy")?.toLowerCase()))
    violations.push(
      `/* の Referrer-Policy は ${REFERRER_POLICIES.join(" / ")} のいずれかが必要です`
    );
  if (!disablesFeatures(get("/*", "Permissions-Policy")))
    violations.push(
      `/* の Permissions-Policy は ${DISABLED_FEATURES.map((f) => `${f}=()`).join(", ")} が必要です`
    );
  const hstsValue = get("/*", "Strict-Transport-Security");
  const hsts = maxAgeOf(hstsValue, ";");
  const hstsNames = parseDirectives(hstsValue, ";").map(([name]) => name);
  if (
    hsts === null ||
    hsts < YEAR ||
    !hstsNames.includes("includesubdomains") ||
    !hstsNames.includes("preload")
  )
    violations.push(
      `/* の Strict-Transport-Security は max-age=${YEAR} 以上と includeSubDomains と preload が必要です`
    );
  const astro = get("/_astro/*", "Cache-Control") ?? "";
  const astroAge = maxAgeOf(astro);
  if (
    !parseDirectives(astro).some(([name]) => name === "immutable") ||
    astroAge === null ||
    astroAge < YEAR
  )
    violations.push(
      `/_astro/* の Cache-Control は immutable かつ max-age=${YEAR} 以上が必要です`
    );
  return violations;
}

// script-src / style-src が 'self' のみであることを検証する。以降の HTML 検査は
// この前提 (同一オリジンのみ・インライン不可) をハードコードしているため、
// _headers 側が緩められたら失敗させる。
export function checkCspPolicy(csp) {
  if (csp === null) {
    return ["Content-Security-Policy がありません"];
  }
  const directives = new Map();
  for (const part of csp.split(";")) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const name = tokens[0].toLowerCase();
    if (!directives.has(name)) directives.set(name, tokens.slice(1));
  }
  const violations = [];
  for (const name of ["script-src", "style-src"]) {
    const values = directives.get(name);
    if (values === undefined) {
      violations.push(`CSP に ${name} がありません`);
    } else if (values.length !== 1 || values[0].toLowerCase() !== "'self'") {
      violations.push(
        `CSP の ${name} は 'self' のみ許可です (現在: ${values.join(" ") || "(空)"})`
      );
    }
  }
  // script / style 以外の参照 (img / iframe / form / base 等) を HTML 側で検査する前提
  // (同一オリジンのみ、img は data: も可) を _headers 側が緩められたら失敗させる (#254)。
  // 値は大文字小文字・順序を無視した集合として比較する。
  const required = {
    "default-src": ["'self'"],
    "img-src": ["'self'", "data:"],
    "connect-src": ["'self'"],
    "object-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
  };
  for (const [name, expected] of Object.entries(required)) {
    const values = directives.get(name);
    if (values === undefined) {
      violations.push(`CSP に ${name} がありません`);
      continue;
    }
    const actual = [...new Set(values.map((v) => v.toLowerCase()))].sort();
    if (actual.join(" ") !== [...expected].sort().join(" ")) {
      violations.push(
        `CSP の ${name} は ${expected.join(" ")} のみ許可です (現在: ${values.join(" ") || "(空)"})`
      );
    }
  }
  // 要素 / 属性専用ディレクティブは script-src / style-src より優先される (#221)。
  // 存在する場合は HTML 検査の前提 (同一オリジンのみ) を超えないよう 'self' か
  // 属性専用は HTML 検査が常にインライン属性を拒否するので 'none' も許可する。
  // 要素専用の 'none' は HTML 検査が同一オリジンの script / stylesheet を許可し続け
  // 矛盾するため、'self' のみ許可する (#223)。
  const allowed = {
    "script-src-elem": ["'self'"],
    "style-src-elem": ["'self'"],
    "script-src-attr": ["'self'", "'none'"],
    "style-src-attr": ["'self'", "'none'"],
    // 存在すると default-src より優先される取得系ディレクティブ (#557)。
    "child-src": ["'self'", "'none'"],
    "font-src": ["'self'", "'none'"],
    "frame-src": ["'self'", "'none'"],
    "manifest-src": ["'self'", "'none'"],
    "media-src": ["'self'", "'none'"],
    "worker-src": ["'self'", "'none'"],
  };
  // 上のどれにも無いディレクティブは、緩和かどうかを判断できないので失敗させる (#557)。
  const known = new Set([
    "script-src",
    "style-src",
    ...Object.keys(required),
    ...Object.keys(allowed),
  ]);
  for (const name of directives.keys()) {
    if (!known.has(name))
      violations.push(`CSP の ${name} はこの検査が扱わないディレクティブです`);
  }
  for (const [name, ok] of Object.entries(allowed)) {
    const values = directives.get(name);
    if (values === undefined) continue;
    const v = values.length === 1 ? values[0].toLowerCase() : "";
    if (!ok.includes(v)) {
      violations.push(
        `CSP の ${name} は ${ok.join(" または ")} のみ許可です (現在: ${values.join(" ") || "(空)"})`
      );
    }
  }
  return violations;
}

// ブラウザは属性値の文字参照を復号してから URL として解釈する。URL の判定に
// 影響しうる名前付き参照のみ扱い、未知の名前はそのまま残す (#137)。
const NAMED_REFS = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  sol: "/",
  bsol: "\\",
  colon: ":",
  period: ".",
  Tab: "\t",
  NewLine: "\n",
};

function decodeCharRefs(value) {
  return value.replace(
    /&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([A-Za-z]+);)/g,
    (whole, hex, dec, name) => {
      if (name !== undefined) return NAMED_REFS[name] ?? whole;
      const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
        ? String.fromCodePoint(code)
        : whole;
    }
  );
}

// 属性列を先頭から順に走査し、引用符内の文字列を別属性として拾わない (#139)。
// 同名属性が重複した場合は HTML 仕様どおり最初のものを採用する。
// decode は値の復号方法。呼び出し側で 1 回だけ復号するときは素通しにする (#476)。
export function parseAttrs(attrs, decode = decodeCharRefs) {
  const map = new Map();
  const re = /([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
  for (const m of attrs.matchAll(re)) {
    const name = m[1].toLowerCase();
    if (map.has(name)) continue;
    const raw = m[2] ?? m[3] ?? m[4] ?? "";
    map.set(name, decode(raw));
  }
  return map;
}

// on で始まる属性はインラインイベントハンドラー (onclick 等)。data-onclick は対象外。
function collectHandlers(rawAttrs, violations) {
  for (const name of parseAttrs(rawAttrs).keys()) {
    if (/^on[a-z]/.test(name)) {
      violations.push(
        `インラインイベントハンドラー ${name} は script-src 'self' で拒否されます`
      );
    } else if (name === "style") {
      // style 属性も style-src 'self' で拒否される (#217)。
      violations.push(
        "インライン style 属性は style-src 'self' で拒否されます"
      );
    }
  }
}

// rel に stylesheet を含む link の href は style-src 'self' に従い同一オリジンのみ許可 (#215)。
function collectStylesheet(rawAttrs, siteOrigin, violations) {
  const attrs = parseAttrs(rawAttrs);
  const rel = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/);
  if (!rel.includes("stylesheet")) return;
  const href = attrs.get("href");
  if (href === undefined) return;
  try {
    if (new URL(href.trim(), `${siteOrigin}/`).origin !== siteOrigin) {
      violations.push(`別オリジンの stylesheet href は拒否されます: ${href}`);
    }
  } catch {
    violations.push(`stylesheet href を解釈できません: ${href}`);
  }
}

// a / area の href が javascript: URL なら script-src 'self' で拒否される (#243)。
// URL パーサーは先頭の C0 制御文字・空白を除去し、タブ / 改行を全て取り除くので同じ正規化をする。
function collectJavascriptUrl(rawAttrs, violations) {
  const href = parseAttrs(rawAttrs).get("href");
  if (href === undefined) return;
  const normalized = href
    // biome-ignore lint/suspicious/noControlCharactersInRegex: URL 仕様の C0 制御文字除去
    .replace(/^[\u0000- ]+/, "")
    .replace(/[\t\n\r]/g, "");
  if (/^javascript:/i.test(normalized)) {
    violations.push(
      `javascript: URL の href は script-src 'self' で拒否されます: ${href}`
    );
  }
}

// URL を解釈して同一オリジンか判定する。URL パーサーと同じく先頭の C0 制御文字・空白と
// タブ / 改行を除去する。allowData なら data: URL も許可 (img-src 'self' data:)。
function checkSameOriginRef(label, value, siteOrigin, violations, allowData) {
  const normalized = value
    // biome-ignore lint/suspicious/noControlCharactersInRegex: URL 仕様の C0 制御文字除去
    .replace(/^[\u0000- ]+/, "")
    .replace(/[\t\n\r]/g, "");
  if (allowData && /^data:/i.test(normalized)) return;
  try {
    if (new URL(normalized, `${siteOrigin}/`).origin !== siteOrigin) {
      violations.push(`別オリジンの ${label} は CSP で拒否されます: ${value}`);
    }
  } catch {
    violations.push(`${label} を解釈できません: ${value}`);
  }
}

// srcset は「URL [記述子]」をカンマ区切りで並べた値。空白区切りのトークンのうち
// 記述子 (1x / 100w) とカンマだけのものを除いたものを URL として扱う。
// HTML Standard の srcset 解析に従う: 空白とカンマを読み飛ばし、空白までを URL とする。
// URL 末尾にカンマがあればそこで候補が終わり (記述子なし)、無ければ次のカンマ
// (括弧の外) までが記述子。記述子直後のカンマに空白は不要で、data: URL 内のカンマは保持される。
function srcsetUrls(srcset) {
  const urls = [];
  let i = 0;
  while (i < srcset.length) {
    while (i < srcset.length && /[\s,]/.test(srcset[i])) i += 1;
    const start = i;
    while (i < srcset.length && !/\s/.test(srcset[i])) i += 1;
    const url = srcset.slice(start, i).replace(/,+$/, "");
    if (url !== "") urls.push(url);
    if (srcset[i - 1] === ",") continue;
    let depth = 0;
    while (i < srcset.length && !(srcset[i] === "," && depth === 0)) {
      if (srcset[i] === "(") depth += 1;
      else if (srcset[i] === ")" && depth > 0) depth -= 1;
      i += 1;
    }
  }
  return urls;
}

// 取得を伴う rel (icon / preload 等)。canonical / alternate / author 等は取得しないので対象外。
const FETCH_RELS = new Set([
  "icon",
  "apple-touch-icon",
  "apple-touch-icon-precomposed",
  "mask-icon",
  "manifest",
  "preload",
  "prefetch",
  "modulepreload",
  "preconnect",
  "dns-prefetch",
  "prerender",
]);

// script / stylesheet 以外の外部参照は default-src / img-src / frame / form-action /
// base-uri 'self' で拒否されるため、同一オリジンのみ許可する (#254)。
// [タグ, 属性, data: を許可するか]。
const REF_ATTRS = [
  ["img", "src", true],
  ["source", "src", false],
  ["video", "src", false],
  ["video", "poster", true],
  ["audio", "src", false],
  ["track", "src", false],
  ["iframe", "src", false],
  ["embed", "src", false],
  ["object", "data", false],
  ["input", "src", true],
  ["form", "action", false],
  ["button", "formaction", false],
  ["input", "formaction", false],
  ["base", "href", false],
  // SVG の image / feImage も img-src の対象 (#552)。タグ名は小文字化して比較する。
  ["image", "href", true],
  ["image", "xlink:href", true],
  ["feimage", "href", true],
  ["feimage", "xlink:href", true],
];

function collectExternalRefs(tag, rawAttrs, siteOrigin, violations) {
  const attrs = parseAttrs(rawAttrs);
  for (const [t, name, allowData] of REF_ATTRS) {
    const value = attrs.get(name);
    if (t === tag && value !== undefined) {
      checkSameOriginRef(
        `${tag} ${name}`,
        value,
        siteOrigin,
        violations,
        allowData
      );
    }
  }
  if (tag === "img" || tag === "source") {
    const srcset = attrs.get("srcset");
    if (srcset !== undefined) {
      for (const url of srcsetUrls(srcset)) {
        checkSameOriginRef(
          `${tag} srcset`,
          url,
          siteOrigin,
          violations,
          true // img-src 'self' data:
        );
      }
    }
  }
  if (tag === "link") {
    const rel = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/);
    const href = attrs.get("href");
    // 画像 preload は href を省略して imagesrcset だけで取得させられる。
    const imagesrcset = attrs.get("imagesrcset");
    if (imagesrcset !== undefined && rel.includes("preload")) {
      for (const url of srcsetUrls(imagesrcset)) {
        checkSameOriginRef(
          "link imagesrcset",
          url,
          siteOrigin,
          violations,
          true // img-src 'self' data:
        );
      }
    }
    // stylesheet を含む場合は collectStylesheet が検査済み (二重報告しない)。
    if (
      href !== undefined &&
      !rel.includes("stylesheet") &&
      rel.some((r) => FETCH_RELS.has(r))
    ) {
      checkSameOriginRef(
        `link (${rel.join(" ")}) href`,
        href,
        siteOrigin,
        violations,
        rel.some((r) => r.includes("icon"))
      );
    }
  }
}

export function findViolations(html, siteOrigin) {
  const violations = [];
  // HTML コメントは実行されないので、script と同じ正規表現の選択肢として先頭から
  // 順に消費し読み飛ばす。script 本文中の "<!--" はその script が先に消費される (#144)。
  // 閉じていないコメントは仕様どおり入力末尾まで、"<!-->" / "<!--->" は空コメント。
  // textarea / title (RCDATA) と style (raw text) は中身がテキスト扱いなので、対応する終了タグ
  // (無ければ入力末尾) まで同様に読み飛ばす (#153)。終了タグは開始した要素名と
  // 同じものだけを対象にする (#158)。script 以外の開始タグも最後の選択肢として
  // 引用符付き属性値ごと消費し、属性値内の "<script>" を拾わない (#167)。
  // タグ名の終端は \b ではなく空白 / "/" / ">" の先読みで判定する。\b だと
  // "<textarea-example>" のようなハイフン付き別要素も一致してしまう (#193)。
  // template の内容は文書に挿入されるまで実行されないので、開始 / 終了タグを入れ子の
  // 深さで数え、対応する終了タグ (無ければ入力末尾) まで script を判定しない (#207)。
  // style-src 'self' に反するインライン style 要素と、script-src に反する on* 属性
  // (インラインイベントハンドラー) も同じ走査で検知する (#211)。template 内は対象外。
  const re =
    /<!--(?:-?>|[\s\S]*?(?:-->|$))|<(?<rcdata>textarea|title)(?=[\s/>])(?<rcAttrs>(?:"[^"]*"|'[^']*'|[^'">])*)>[\s\S]*?(?:<\/\k<rcdata>\s*>|$)|<style(?=[\s/>])(?<styleAttrs>(?:"[^"]*"|'[^']*'|[^'">])*)>[\s\S]*?(?:<\/style\s*>|$)|<(?<tplOpen>template)(?=[\s/>])(?<tplAttrs>(?:"[^"]*"|'[^']*'|[^'">])*)>|(?<tplClose><\/template\s*>)|<script(?=[\s/>])(?<attrs>(?:"[^"]*"|'[^']*'|[^'">])*)>(?<body>[\s\S]*?)<\/script\s*>|<(?<tagName>[a-z][^\s/>]*)(?<tagAttrs>(?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  let templateDepth = 0;
  for (const m of html.matchAll(re)) {
    const g = m.groups;
    if (g.tplOpen !== undefined && templateDepth === 0)
      collectHandlers(g.tplAttrs, violations);
    if (g.tplOpen !== undefined) templateDepth += 1;
    else if (g.tplClose !== undefined)
      templateDepth = Math.max(0, templateDepth - 1);
    if (templateDepth > 0) continue;
    if (g.styleAttrs !== undefined) {
      violations.push(
        "インライン style 要素は style-src 'self' で拒否されます"
      );
      collectHandlers(g.styleAttrs, violations);
      continue;
    }
    if (g.rcAttrs !== undefined) collectHandlers(g.rcAttrs, violations);
    if (g.tagAttrs !== undefined) {
      collectHandlers(g.tagAttrs, violations);
      const tag = g.tagName.toLowerCase();
      if (tag === "link") collectStylesheet(g.tagAttrs, siteOrigin, violations);
      else if (tag === "a" || tag === "area")
        collectJavascriptUrl(g.tagAttrs, violations);
      collectExternalRefs(tag, g.tagAttrs, siteOrigin, violations);
    }
    if (g.attrs === undefined) continue;
    collectHandlers(g.attrs, violations);
    const attrs = parseAttrs(g.attrs);
    const body = g.body;
    const type = (attrs.get("type") ?? "").trim().toLowerCase();
    if (!JS_TYPES.has(type)) continue;
    const src = attrs.get("src");
    if (src === undefined) {
      violations.push(
        "インラインスクリプトは script-src 'self' で拒否されます" +
          (body.trim() ? "" : " (空の script 要素)")
      );
      continue;
    }
    let origin;
    try {
      origin = new URL(src, `${siteOrigin}/`).origin;
    } catch {
      violations.push(`script src を解釈できません: ${src}`);
      continue;
    }
    if (origin !== siteOrigin) {
      violations.push(`別オリジンの script src は拒否されます: ${src}`);
    }
  }
  return violations;
}

// CSS の字句単位。コメント・文字列・識別子 (エスケープ込み) と、それ以外の 1 文字。
// 識別子の形にしてから比べるので、u\72l( のような書き方も url( として扱える。
const CSS_TOKEN =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: CSS の識別子は ASCII 外の文字を含む
  /(?<comment>\/\*[\s\S]*?(?:\*\/|$))|(?<string>"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?)|(?<ident>(?:[-\w]|[^\x00-\x7f]|\\(?:[0-9a-fA-F]{1,6}[ \t\n]?|[^\n0-9a-fA-F]))+)|(?<space>[ \t\n]+)|(?<other>[\s\S])/g;

// 引数の文字列を URL として取得する関数 (url() は別に扱う)。
const CSS_STRING_URL_FUNCTIONS = new Set([
  "image-set",
  "-webkit-image-set",
  "image",
  "cross-fade",
  "src",
]);

function decodeCssIdent(ident) {
  return ident.replace(
    /\\(?:([0-9a-fA-F]{1,6})[ \t\n]?|([\s\S]))/g,
    (_, hex, ch) => {
      if (hex === undefined) return ch;
      const code = Number.parseInt(hex, 16);
      return code <= 0x10ffff ? String.fromCodePoint(code) : "\ufffd";
    }
  );
}

// url() と @import の参照先を取り出す (#559)。解釈できない書き方は黙って飛ばさず
// errors に積む。allowData は img-src に従う参照 (data: 可) かどうか。
function collectCssRefs(css) {
  const tokens = [
    ...css.replace(/\r\n?|\f/g, "\n").matchAll(CSS_TOKEN),
  ].flatMap((m) => {
    const [type, text] = Object.entries(m.groups).find(
      ([, v]) => v !== undefined
    );
    return type === "comment" ? [] : [{ type, text }];
  });
  const refs = [];
  const errors = [];
  const blocks = []; // 開いている { } ごとの at-rule 名
  const functions = []; // 開いている ( ) ごとの関数名
  let atRule = "";

  const skipSpace = (i) => {
    while (tokens[i]?.type === "space") i += 1;
    return i;
  };
  const addString = (text, label, allowData) => {
    const closed = text.length > 1 && text.endsWith(text[0]);
    const value = text.slice(1, -1);
    if (!closed || value.includes("\\"))
      errors.push(`${label} の文字列を解釈できません: ${text}`);
    else refs.push({ label, value, allowData });
  };
  // tokens[open] は url の直後の "("。読み終えた ")" の位置を返す。
  const readUrl = (open, label, allowData) => {
    let i = skipSpace(open + 1);
    const quoted = tokens[i]?.type === "string";
    let value = "";
    for (; i < tokens.length && tokens[i].text !== ")"; i += 1)
      value += tokens[i].text;
    if (i >= tokens.length) {
      errors.push(`${label} が閉じていません: ${value}`);
    } else if (quoted) {
      addString(tokens[skipSpace(open + 1)].text, label, allowData);
    } else if (/["'(\\\s]|\/\*/.test(value.trim())) {
      errors.push(`${label} を解釈できません: ${value}`);
    } else {
      // コメントは引用符なし url() の中ではコメントにならない (上で失敗させる)。
      refs.push({ label, value: value.trim(), allowData });
    }
    return i;
  };
  const allowsData = () => !blocks.includes("font-face");

  for (let i = 0; i < tokens.length; i += 1) {
    const { type, text } = tokens[i];
    if (type === "string") {
      if (text.length === 1 || !text.endsWith(text[0]))
        errors.push(`閉じていない文字列があります: ${text}`);
      else if (CSS_STRING_URL_FUNCTIONS.has(functions.at(-1)))
        addString(text, `${functions.at(-1)}()`, allowsData());
    } else if (type === "ident") {
      const name = decodeCssIdent(text).toLowerCase();
      if (tokens[i + 1]?.text !== "(") continue;
      if (name === "url") {
        i = readUrl(i + 1, "url()", allowsData());
      } else {
        if (
          name === "var" &&
          functions.some((f) => CSS_STRING_URL_FUNCTIONS.has(f))
        )
          errors.push("画像関数の中の var() は参照先を解釈できません");
        functions.push(name);
        i += 1;
      }
    } else if (text === "@" && tokens[i + 1]?.type === "ident") {
      atRule = decodeCssIdent(tokens[i + 1].text).toLowerCase();
      i += 1;
      if (atRule !== "import") continue;
      const next = skipSpace(i + 1);
      if (tokens[next]?.type === "string") {
        addString(tokens[next].text, "@import", false);
        i = next;
      } else if (
        decodeCssIdent(tokens[next]?.text ?? "").toLowerCase() === "url" &&
        tokens[next + 1]?.text === "("
      ) {
        i = readUrl(next + 1, "@import", false);
      } else {
        errors.push("@import の参照先を解釈できません");
      }
    } else if (text === "(") {
      functions.push("");
    } else if (text === ")") {
      functions.pop();
    } else if (text === "{") {
      blocks.push(atRule);
      atRule = "";
    } else if (text === "}") {
      blocks.pop();
      atRule = "";
    } else if (text === ";") {
      atRule = "";
    }
  }
  return { refs, errors };
}

// CSS の参照先が別オリジンでなく、同一オリジンなら distDir に実在することを検査する。
// cssPath は distDir からの相対パス ("/" 区切り)。相対 URL の基準になる。
export function findCssViolations(css, siteOrigin, distDir, cssPath) {
  const { refs, errors: violations } = collectCssRefs(css);
  const base = new URL(cssPath, `${siteOrigin}/`);
  for (const { label, value, allowData } of refs) {
    // 文書内参照 (SVG のフィルター等) は取得を伴わない。
    if (value.startsWith("#")) continue;
    if (value.trim() === "") {
      violations.push(`${label} の参照先が空です`);
      continue;
    }
    if (/^\s*data:/i.test(value)) {
      if (!allowData)
        violations.push(`${label} の data: URL は CSP で拒否されます`);
      continue;
    }
    const before = violations.length;
    checkSameOriginRef(label, value, siteOrigin, violations, false);
    if (violations.length > before) continue;
    let found = false;
    try {
      const path = join(
        distDir,
        decodeURIComponent(new URL(value, base).pathname)
      );
      found = statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
    } catch {
      // 復号できないパスは参照切れとして扱う。
    }
    if (!found) violations.push(`${label} の参照先がありません: ${value}`);
  }
  return violations;
}

function* distFiles(dir, extension) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* distFiles(path, extension);
    else if (entry.name.endsWith(extension)) yield path;
  }
}

export function htmlFiles(dir) {
  return distFiles(dir, ".html");
}

function main() {
  const siteOrigin = readSiteOrigin();
  let failures = 0;
  // デプロイされるのは dist/ なので、ソースに加えて成果物の _headers も検証する (#392)。
  for (const name of ["public/_headers", "dist/_headers"]) {
    const path = join(ROOT, name);
    let violations = ["ファイルがありません"];
    if (existsSync(path)) {
      const text = readFileSync(path, "utf8");
      violations = [...checkCspPolicy(extractCsp(text)), ...checkHeaders(text)];
    }
    for (const v of violations) {
      console.error(`${name}: ${v}`);
      failures += 1;
    }
  }
  let count = 0;
  for (const file of htmlFiles(DIST)) {
    count += 1;
    for (const v of findViolations(readFileSync(file, "utf8"), siteOrigin)) {
      console.error(`${file}: ${v}`);
      failures += 1;
    }
  }
  if (count === 0) {
    console.error("dist/ に HTML がありません。先に build を実行してください");
    process.exit(1);
  }
  for (const file of distFiles(DIST, ".css")) {
    const cssPath = relative(DIST, file).split(sep).join("/");
    const css = readFileSync(file, "utf8");
    for (const v of findCssViolations(css, siteOrigin, DIST, cssPath)) {
      console.error(`${file}: ${v}`);
      failures += 1;
    }
  }
  if (failures > 0) process.exit(1);
  console.log(`CSP script-src 検査: ${count} ファイル OK`);
}

// argv[1] との文字列比較は、シンボリックリンク経由の起動で無検査の成功になる (#288)。
if (import.meta.main) main();
