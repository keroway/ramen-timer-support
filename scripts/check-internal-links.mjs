#!/usr/bin/env node
// dist/**/*.html の内部ナビゲーションリンク (a / area の href) が dist/ 内の成果物を
// 指すことをオフラインで検証する (#263)。外部オリジン・mailto: 等は対象外で、
// フラグメント (#...) とクエリの中身は検証しない。

import { readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { htmlFiles, parseAttrs, readSiteOrigin } from "./check-csp-scripts.mjs";

const DIST = fileURLToPath(new URL("../dist", import.meta.url));

// コメントと、中身がテキスト扱いの要素は読み飛ばす。開始タグは引用符付き属性値ごと
// 消費し、属性値内の "<a href>" を拾わない。
const TOKEN =
  /<!--(?:-?>|[\s\S]*?(?:-->|$))|<(?<raw>script|style|textarea|title)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?(?:<\/\k<raw>\s*>|$)|<(?<tag>[a-z][^\s/>]*)(?<attrs>(?:"[^"]*"|'[^']*'|[^'">])*)>/gi;

// base は最初の href 付き <base> の値 (HTML Standard の文書の base URL)。
export function findLinks(html) {
  const links = [];
  let base;
  for (const { groups } of html.matchAll(TOKEN)) {
    const tag = groups.tag?.toLowerCase();
    if (tag !== "a" && tag !== "area" && tag !== "base") continue;
    const href = parseAttrs(groups.attrs).get("href");
    if (href === undefined) continue;
    if (tag === "base") base ??= href;
    else links.push(href);
  }
  return { base, links };
}

// "%2F.." などの復号で distDir の外を指すパスは成果物とみなさない。
function isInside(dir, path) {
  const rel = relative(dir, path);
  return rel !== ".." && !rel.startsWith(`..${sep}`);
}

// base がない、または解釈できなければページ URL が基準になる。
function baseUrl(base, pageUrl) {
  if (base === undefined || !URL.canParse(base, pageUrl)) return pageUrl;
  return new URL(base, pageUrl);
}

function isFile(path) {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

// 末尾 "/" はディレクトリの index.html。それ以外は同名ファイル / .html / index.html。
function candidates(distDir, pathname) {
  const path = join(distDir, pathname);
  if (pathname.endsWith("/")) return [join(path, "index.html")];
  return [path, `${path}.html`, join(path, "index.html")];
}

// 戻り値は { count: 検査した HTML 数, broken: [{ source, href, expected }] }。
export function checkInternalLinks(distDir, siteOrigin) {
  const broken = [];
  let count = 0;
  for (const file of htmlFiles(distDir)) {
    count += 1;
    const source = relative(distDir, file).split(sep).join("/");
    const pageUrl = new URL(
      source.replace(/(^|\/)index\.html$/, "$1"),
      `${siteOrigin}/`
    );
    const { base, links } = findLinks(readFileSync(file, "utf8"));
    const resolveFrom = baseUrl(base, pageUrl);
    for (const href of links) {
      let url;
      let pathname;
      try {
        url = new URL(href, resolveFrom);
        if (url.origin !== siteOrigin) continue;
        pathname = decodeURIComponent(url.pathname);
        if (pathname.includes("\0")) throw new Error("NUL を含むパス");
      } catch {
        broken.push({ source, href, expected: "(解釈できない URL)" });
        continue;
      }
      const paths = candidates(distDir, pathname);
      if (paths.some((p) => isInside(distDir, p) && isFile(p))) continue;
      const expected = paths
        .map((p) => relative(distDir, p).split(sep).join("/"))
        .join(" / ");
      broken.push({ source, href, expected });
    }
  }
  return { count, broken };
}

function main() {
  const { count, broken } = checkInternalLinks(DIST, readSiteOrigin());
  if (count === 0) {
    console.error("dist/ に HTML がありません。先に build を実行してください");
    process.exit(1);
  }
  for (const { source, href, expected } of broken) {
    console.error(
      `dist/${source}: リンク切れ href="${href}" (欠落: ${expected})`
    );
  }
  if (broken.length > 0) process.exit(1);
  console.log(`内部リンク検査: ${count} ファイル OK`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
