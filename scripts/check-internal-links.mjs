#!/usr/bin/env node
// dist/**/*.html の内部ナビゲーションリンク (a / area の href) が dist/ 内の成果物を
// 指すことをオフラインで検証する (#263)。外部オリジン・mailto: 等は対象外で、
// クエリの中身は検証しない。スキップリンク (class="skip-link" の href="#...") は、
// 同じページに対応する id があることを検証する (#265)。その他のリンクの
// フラグメントも、遷移先の HTML に対応する id があることを検証する (#360)。
// 各ページに <main> へ遷移するスキップリンクがあることも検証する (#271)。
// そのリンクは同じページ内に遷移し、Tab で選べる必要がある (#350)。
// 同一オリジンの og:image も dist/ 内のファイルを指すことを検証する (#266)。
// そのファイルが画像であることも検証する (#341)。形式は読み取れる PNG に
// 限る (#351)。og:image:width / height があれば実寸と一致することも検証する
// (#362)。
// 同一オリジンの rel=icon /apple-touch-icon の link も同様に検証する (#270)。
// 同一オリジンの rel=stylesheet の link も同様に検証する (#276)。
// 参照先の CSS が空 (空白とコメントだけを含む) でないことも検証する (#371)。
// robots.txt と同一オリジンの Sitemap 行があることも検証する (#277)。
// 各ページに同一オリジンの rel=stylesheet の link があることも検証する (#282)。
// サイトマップは XML として読み、urlset の同一オリジンの <loc> が dist/ のページを
// 指すことを検証する (#283)。要素はサイトマップの名前空間に属するものだけを
// 数える (#324)。掲載先の成果物は HTML に限る (#379)。<url> と <sitemap> は
// <loc> をちょうど 1 つ持つ (#394)。
// サイトマップ群に / と /privacy/ が掲載されていることも検証する (#286)。
// noindex 必須の 404 ページが掲載されていないことも検証する (#352)。
// 各ページに og:image の meta タグがあることも検証する (#292)。
// カスタム 404 ページ (404.html) があることも検証する (#304)。
// トップとプライバシーポリシーの canonical と og:url が、そのページ自身の URL を
// 指すことも検証する (#305)。
// トップに公式窓口宛ての mailto: 問い合わせリンクがあることも検証する (#306, #310)。
// プライバシーポリシーに本文を持つ日英両方の言語セクションがあることも検証する (#311)。
// トップに /privacy/ へ遷移できるリンクがあることも検証する (#312)。
// 404 ページにも同じ導線があることを検証する (#347)。404 の導線は深い URL で
// 表示されても遷移できるものに限る (#382)。404 の CSS とアイコンの参照も、
// 深い URL で解決して検証する (#386)。404 のスキップリンクも、深い URL で表示した
// 文書の中にとどまることを検証する (#393)。
// 404 ページにはサポートトップ (/) へ戻る導線があることも検証する (#374)。
// プライバシーポリシーに最終更新日を表示する <time> があること (#318) と、その表示テキストが
// datetime と一致すること (#329) も検証する。
// プライバシーポリシーの日英それぞれの言語セクションに公式窓口宛ての mailto:
// リンクがあることも検証する (#340)。
// 両ページの公式窓口宛てリンクの本文にアドレスがあれば、公式窓口と一致することも
// 検証する (#538)。
// 各ページに同一オリジンの rel=icon と apple-touch-icon の link があることも
// 検証する (#334)。
// 同一オリジンの rel=icon の参照先は SVG、apple-touch-icon の参照先は読み取れる
// PNG であることも検証する (#357)。apple-touch-icon に sizes があれば実寸と
// 一致することも検証する (#366)。
// robots.txt の全クローラ向け規則が / と /privacy/ を拒否しないことも検証する
// (#346)。
// 日英それぞれの言語セクションに、番号付き (1〜7) の h3 見出しと本文を持つ項目が
// 揃っていることも検証する (#356)。
// 共有レイアウトを使う日本語ページのルート要素が lang="ja" であることも検証する
// (#367)。
// トップとプライバシーポリシーに空でない共有用の og:title と og:description が
// あることも検証する (#375)。
// 共有レイアウトを使うページに width=device-width を持つ viewport の meta タグが
// あることも検証する (#387)。
// 404 ページの <main> に、表示される見出しと本文があることも検証する (#411)。
// og:image の URL が HTTP か HTTPS であることも検証する (#413)。
// 404 ページのリンクは、必須導線以外も 1 件ずつ深い URL で解決して検証する (#450)。
// noscript の中の id はフラグメントの遷移先に数えない (#455)。
// noscript の中の noindex・canonical・OGP は必須の指定に数えない (#469)。
// 404 の og:image の参照も、深い URL で解決して検証する (#472)。
// トップとプライバシーポリシーの <main> に、表示される空でない h1 があることも
// 検証する (#478)。
// open のない <dialog> の中身は、表示や操作を求める判定に数えない (#483)。
// popover 属性を持つ要素の中身も同じく数えない (#490)。
// 最終更新日と言語セクションの本文・項目も、閉じた <details> の隠れた部分は
// 数えない (#546)。
// トップとプライバシーポリシーのフッター (nav.site-nav) で aria-current="page" が
// 1 件だけあり自ページを指すこと、404 にはないことも検証する (#566)。inert の中と
// 閉じた details の隠れた部分の指定は数えない (#570)。

import { readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, inflateSync } from "node:zlib";
import { htmlFiles, parseAttrs, readSiteOrigin } from "./check-csp-scripts.mjs";

// 参照先ファイルの実在を検証する link の rel。
const ASSET_RELS = new Set(["icon", "apple-touch-icon", "stylesheet"]);
// 全ページに必須のアイコンの rel (#334)。
const REQUIRED_ICON_RELS = ["icon", "apple-touch-icon"];
// 公式の問い合わせ窓口 (README の Contact)。
const CONTACT_ADDRESS = "app@keroway.com";
// サイトマップへの掲載が必須のページ (404 は対象外)。
const REQUIRED_PAGES = ["/", "/privacy/"];
// robots の meta タグの期待値 (true は noindex 必須、false は noindex 禁止)。
const NOINDEX_PAGES = new Map([
  ["index.html", false],
  ["privacy/index.html", false],
  ["404.html", true],
]);
// /privacy/ へ遷移できるリンクが必須のページ (#312, #347)。
const PRIVACY_LINK_PAGES = new Set(["index.html", "404.html"]);
// サポートトップ (/) へ遷移できるリンクが必須のページ (#374, #565)。
const HOME_LINK_PAGES = new Set(["privacy/index.html", "404.html"]);
// プライバシーポリシーに必須の言語セクション (日英併記)。
const POLICY_LANGS = ["ja", "en"];
// 各言語セクションに必須の項目の番号 (見出し 1〜7) (#356)。
const POLICY_ITEMS = ["1", "2", "3", "4", "5", "6", "7"];
// canonical と og:url がページ自身の URL を指すべきページ。og:title と
// og:description (#375) もこのページに必須。
const CANONICAL_PAGES = new Set(["index.html", "privacy/index.html"]);
// 共有用のタイトルと説明の property。
const OG_TEXT_PROPERTIES = ["og:title", "og:description"];
const DIST = fileURLToPath(new URL("../dist", import.meta.url));

// コメントと、中身がテキスト扱いの要素は読み飛ばす。開始タグは引用符付き属性値ごと
// 消費し、属性値内の "<a href>" を拾わない。
const TOKEN =
  /<!--(?:-?>|[\s\S]*?(?:-->|$))|<\/(?<end>[a-z][^\s/>]*)[^>]*>|<(?<raw>script|style|textarea|title)(?=[\s/>])(?<rawAttrs>(?:"[^"]*"|'[^']*'|[^'">])*)>[\s\S]*?(?:<\/\k<raw>\s*>|$)|<(?<tag>[a-z][^\s/>]*)(?<attrs>(?:"[^"]*"|'[^']*'|[^'">])*)>/gi;

// 終了タグを持たない要素 (HTML Standard の void elements)。
const VOID_TAGS = new Set(
  "area base br col embed hr img input link meta source track wbr".split(" ")
);

// HTML Standard の整数の解析規則で負になる値 ("-0" は 0)。
const NEGATIVE_INTEGER = /^[\t\n\f\r ]*-0*[1-9]/;
// 最上位の文書では _parent と _top も現在の閲覧先を指す (HTML Standard, choose a navigable)。
const SAME_DOCUMENT_TARGETS = new Set(["", "_self", "_parent", "_top"]);

// media の全クエリが印刷向けか not all なら、画面にはスタイルが適用されない
// (#293, #300)。
function neverMatchesScreen(media) {
  if (!media?.trim()) return false;
  return media
    .split(",")
    .every((q) =>
      /^\s*((only\s+)?print(\s+and\b.*)?|not\s+(screen|all))\s*$/is.test(q)
    );
}

// 空白とゼロ幅スペースを表す文字参照と、表示アドレスの区切りを表す
// commat・period (#544)。nbsp と数値参照はセミコロンなしでも復号される
// (HTML Standard, character reference state)。
const CHAR_REF =
  /&(?:#[xX]([\da-fA-F]+);?|#(\d+);?|(commat|period);|nbsp;?|(?:NonBreakingSpace|ensp|emsp|emsp1[34]|numsp|puncsp|thinsp|ThinSpace|hairsp|VeryThinSpace|MediumSpace|Tab|NewLine|ZeroWidthSpace|Negative(?:VeryThin|Thin|Medium|Thick)Space);)/g;
const NAMED_PUNCTUATION = { commat: "@", period: "." };

// テキストが空白 (文字参照で表されたものを含む) 以外を持つか (#335)。
// ゼロ幅スペース (U+200B) は trim で除かれないが、表示されない (#476)。
function hasVisibleText(text) {
  return decodeCharRefs(text).replaceAll("\u200B", "").trim() !== "";
}

// テキストに文字か数字があるか。区切り記号だけの文は説明文にしない (#477)。
// 復号しない名前付き参照の参照名は、セミコロンなし (&middot) でも文字に数えない。
// 参照名は数値参照の復号前に除く (&#38;middot; は "&middot;" と表示される) (#484)。
function hasWords(text) {
  return /\p{L}|\p{N}/u.test(
    decodeCharRefs(text.replace(/&[a-z][a-z\d]*;?/gi, ""))
  );
}

// 数値文字参照と commat・period を復号し、空白の名前付き参照は空白にする。
// 1 回の置換で済ませ、復号結果を再び復号しない。
function decodeCharRefs(text) {
  return text.replace(CHAR_REF, (ref, hex, dec, name) => {
    if (name !== undefined) return NAMED_PUNCTUATION[name];
    if (hex === undefined && dec === undefined) return " ";
    const code = Number.parseInt(hex ?? dec, hex ? 16 : 10);
    // 範囲外の参照は U+FFFD として表示されるので、そのまま残す。
    return code <= 0x10ffff ? String.fromCodePoint(code) : ref;
  });
}

// 実在する暦日の YYYY-MM-DD か (#342)。Date は 2 月 30 日などを翌月へ繰り上げるので
// 往復させて照合する。
function isCalendarDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}

// ドメインは大文字小文字を区別せず、ローカル部は区別する (RFC 5321 §2.4)。
function isContactAddress(address) {
  return (
    address.replace(/@.*$/, (domain) => domain.toLowerCase()) ===
    CONTACT_ADDRESS
  );
}

// 表示テキスト中のメールアドレス。和文が空白なしで続いても切り出せるように、
// ASCII の文字だけを読む。後読みで連続文字列の途中からの再走査を避ける。
const DISPLAYED_ADDRESS =
  /(?<![\w.!#$%&'*+/=?^`{|}~-])[\w.!#$%&'*+/=?^`{|}~-]+@[a-z\d-]+(?:\.[a-z\d-]+)*/gi;

// 前後で表示が改行される要素。リンク本文の語がつながって読まれないようにする。
const BLOCK_TAGS = new Set(
  "address article aside blockquote dd details dialog div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr li main nav ol p pre section summary table td th tr ul".split(
    " "
  )
);

// リンク本文に書かれた、公式窓口ではないアドレス (#538)。読者はこれをコピーする。
// text は文字参照を復号済み。
function wrongAddresses(text) {
  const shown = text.replaceAll("\u200B", "");
  return (shown.match(DISPLAYED_ADDRESS) ?? []).filter(
    (address) => !isContactAddress(address)
  );
}

// mailto: の宛先に公式窓口が含まれるか (#306, #310)。
function isContactMailto(href) {
  const match = /^\s*mailto:([^?#]*)/i.exec(href);
  if (match === null) return false;
  try {
    return decodeURIComponent(match[1])
      .split(",")
      .some((a) => isContactAddress(a.trim()));
  } catch {
    return false;
  }
}

// base を適用した解決先が、表示中の文書内にとどまるか (#350)。
function isSamePage(pageUrl, baseHref, href) {
  if (!URL.canParse(href, baseHref)) return false;
  const url = new URL(href, baseHref);
  url.hash = "";
  return url.href === pageUrl.href;
}

// 同一オリジンのプライバシーポリシーへ遷移するリンクか (#312)。
function isPrivacyLink(siteOrigin, baseHref, href) {
  if (!URL.canParse(href, baseHref)) return false;
  const { origin, pathname } = new URL(href, baseHref);
  return origin === siteOrigin && /^\/privacy\/?$/.test(pathname);
}

// 同一オリジンのサポートトップへ遷移するリンクか (#374)。
function isHomeLink(siteOrigin, baseHref, href) {
  if (!URL.canParse(href, baseHref)) return false;
  const { origin, pathname } = new URL(href, baseHref);
  return origin === siteOrigin && pathname === "/";
}

// 最も外側の name 属性付き要素のタグ名と、同名要素の入れ子の深さを追跡する。
// 終了タグを省略した要素は閉じないままになり、後続も部分木の中とみなす
// (検査は失敗側)。
function trackSubtree(name) {
  let openTag;
  let depth = 0;
  return {
    inside: () => depth > 0,
    open(tag, attrs, selfClosing) {
      if (VOID_TAGS.has(tag) || selfClosing) return;
      if (depth > 0) {
        if (tag === openTag) depth += 1;
        // template の終了タグは呼び出し側が消費するので、追跡を始めない。
      } else if (tag !== "template" && attrs.has(name)) {
        openTag = tag;
        depth = 1;
      }
    },
    close(end) {
      if (depth > 0 && end === openTag) depth -= 1;
    },
  };
}

// SVG / MathML の中の `/>` は自己終了で、終了タグを持たない。HTML の要素の `/>`
// は無視されて開始タグのままなので、外来要素の中だけで自己終了を認める (#494)。
function trackForeign() {
  let depth = 0;
  return {
    // 開始タグの要素が、終了タグなしで閉じる外来要素か。
    selfClosing(tag, rawAttrs) {
      const foreign = depth > 0 || tag === "svg" || tag === "math";
      return foreign && /\/\s*$/.test(rawAttrs);
    },
    open(tag, selfClosing) {
      if ((tag === "svg" || tag === "math") && !selfClosing) depth += 1;
    },
    close(end) {
      if ((end === "svg" || end === "math") && depth > 0) depth -= 1;
    },
  };
}

// open のない <details> は、最初の直接の子の <summary> 以外を初期表示で隠す
// (HTML Standard, details 要素)。隠れた部分のリンクは初期の Tab 順に入らない
// (#399)。入れ子の深さは終了タグを省略した要素があるとずれうる。
function trackDetails() {
  const stack = [];
  return {
    // 現在位置が、閉じた details の隠れた部分にあるか。
    hides: () => stack.some((d) => !d.open && d.summary !== "in"),
    // template の終了タグは呼び出し側が消費するので、template は数えない。
    // SVG / MathML の自己終了タグ (selfClosing) には終了タグがない。
    open(tag, attrs, selfClosing) {
      if (VOID_TAGS.has(tag) || tag === "template" || selfClosing) return;
      for (const d of stack) {
        if (tag === "summary" && d === stack.at(-1) && d.depth === 1) {
          d.summary ??= "in";
          if (d.summary === "in") d.summaryDepth = d.depth + 1;
        }
        d.depth += 1;
      }
      if (tag === "details") {
        stack.push({ open: attrs.has("open"), depth: 1, summary: undefined });
      }
    },
    close(end) {
      if (end === undefined || VOID_TAGS.has(end) || stack.length === 0) return;
      for (const d of stack) {
        d.depth -= 1;
        if (d.summary === "in" && d.depth < d.summaryDepth) d.summary = "done";
      }
      while (stack.length > 0 && stack.at(-1).depth === 0) stack.pop();
    },
  };
}

// viewport の meta タグの content が表示幅を端末幅にしているか (#387)。
// 同じキーが重複すれば後の指定を使う。
function parseViewport(content) {
  const pairs = content
    .toLowerCase()
    .split(/[,;]/)
    .map((pair) => pair.split("=").map((part) => part.trim()));
  return new Map(pairs);
}

function isDeviceWidth(content) {
  return parseViewport(content).get("width") === "device-width";
}

// 拡大を無効にする・倍率を制限する指定か (#412)。WCAG 2.2 SC 1.4.4 (200% まで
// 拡大できること) のため、user-scalable=no/0 と、axe の meta-viewport 規則と
// 同じく 5 未満の maximum-scale を制限とみなす。数値でない値も制限として扱う。
function isZoomRestricted(content) {
  const map = parseViewport(content);
  if (["no", "0"].includes(map.get("user-scalable"))) return true;
  if (!map.has("maximum-scale")) return false;
  const max = Number.parseFloat(map.get("maximum-scale"));
  return !(max >= 5);
}

// base は最初の href 付き <base> の値 (HTML Standard の文書の base URL)。
export function findLinks(html) {
  const links = [];
  // <html> の lang (#367)。
  let rootLang;
  // links のうち template の中身でも hidden でも inert でもなく、download も
  // 付かないもの (#312, #328, #454)。
  const usableLinks = [];
  // template の中身でも hidden でも inert でもない公式窓口宛てのリンクがあるか
  // (#306, #322)。
  let hasContactLink = false;
  // 表示される公式窓口宛てリンクの本文 (#538)。contactText は読み取り中のもの。
  const contactTexts = [];
  let contactText;
  const skipTargets = [];
  // 自身も祖先も hidden でないスキップリンクだけが必須リンクの候補になる
  // (#278, #294)。
  const skipCandidates = [];
  // target 属性を持つ最初の <base> の値。リンク自身に target がなければこれを
  // 使う (HTML Standard, get an element's target) (#489)。
  let baseTarget;
  const foreign = trackForeign();
  const hidden = trackSubtree("hidden");
  // inert の部分木はフォーカスも操作もできない (HTML Standard, inert) (#317)。
  const inertAttr = trackSubtree("inert");
  const details = trackDetails();
  const ids = new Set();
  const mainIds = new Set();
  const ogImages = [];
  let hasOgImage = false;
  const ogSizes = [];
  // 直前の og:image の添字。width / height はその画像の指定になる (#523)。
  // スクリプト有効時に働くのは noscript の外の画像だけなので分けて持つ。
  let lastOgImage = -1;
  let liveOgImage = -1;
  let noindex = false;
  let anyNoindex = false;
  // viewport の meta タグの content (#387)。
  const viewports = [];
  const canonicals = [];
  const ogUrls = [];
  // og:title と og:description の { property, content } (#375)。
  const ogTexts = [];
  // meta name="description" の content (#408)。
  const metaDescriptions = [];
  // <head> の中か、<noscript> の中か (#408)。スクリプト有効時に noscript の中身は
  // テキスト扱いで、body の meta は description として働かない。
  let inHead = false;
  let noscriptDepth = 0;
  const assets = [];
  let base;
  // <template> の中身は文書に現れないので、スタイルシートの有無 (#282) や
  // スキップリンクとその遷移先 (#287) には数えない。
  let templateDepth = 0;
  // 表示される nav.site-nav の入れ子の深さと、その中の aria-current="page" の
  // 要素の href (#566)。
  let siteNavDepth = 0;
  const currentLinks = [];
  // 見出し以外に文字か数字を持つ <section lang> の言語 (#311, #484)。
  const bodyLangs = new Set();
  // 操作できる公式窓口リンクを持つ <section lang> の言語 (#340)。
  const contactLangs = new Set();
  let section;
  let inHeading = false;
  // 本文を持つ項目の "言語:番号" (#356)。item は直前の番号付き h3 の番号、
  // itemHeading は読み取り中の h3 の表示テキスト。
  const bodyItems = new Set();
  let item;
  let itemHeading;
  let textStart = 0;
  // 表示される <main> の入れ子の深さと、その中の見出しと見出し以外の表示テキスト
  // があるか (#411)。
  let mainDepth = 0;
  let mainHeading = false;
  // そのうち h1 の表示テキストがあるか (#478)。
  let mainH1 = false;
  let inH1 = false;
  let mainBody = false;
  // リンクのラベルと summary は本文に数えない (#477)。
  let inLink = false;
  let inSummary = false;
  // 日付の datetime と同じテキストを表示する <time> があるか (#318, #329)。
  let hasDate = false;
  // 開いている表示される <time> の { date: datetime の日付, text, depth }。
  let time;
  for (const match of html.matchAll(TOKEN)) {
    const { groups, index } = match;
    // 直前のトークンとの間のテキスト。コメントや script 等はトークンなので含まない。
    // 子要素の中も終了タグまで集め、隠れた部分は除く (#336)。
    if (time && templateDepth === 0) {
      if (noscriptDepth === 0 && !hidden.inside() && !details.hides()) {
        time.text += html.slice(textStart, index);
      }
      if (groups.end?.toLowerCase() === "time") {
        time.depth -= 1;
        if (time.depth === 0) {
          hasDate ||= time.text.trim() === time.date;
          time = undefined;
        }
      }
    }
    if (
      contactText !== undefined &&
      templateDepth === 0 &&
      noscriptDepth === 0 &&
      !hidden.inside()
    ) {
      // 要素やコメントで分かれた文字参照は表示でも復号されないので、結合前に復号する。
      contactText += decodeCharRefs(html.slice(textStart, index));
      const boundary = (groups.tag ?? groups.end)?.toLowerCase();
      if (BLOCK_TAGS.has(boundary)) contactText += "\n";
    }
    if (
      section &&
      !inHeading &&
      templateDepth === 0 &&
      noscriptDepth === 0 &&
      !hidden.inside() &&
      !details.hides() &&
      hasWords(html.slice(textStart, index))
    ) {
      bodyLangs.add(section.lang);
      if (item !== undefined) bodyItems.add(`${section.lang}:${item}`);
    }
    if (
      mainDepth > 0 &&
      templateDepth === 0 &&
      // スクリプト有効時、noscript の中身はテキスト扱いで表示されない。
      noscriptDepth === 0 &&
      !hidden.inside() &&
      !details.hides() &&
      hasVisibleText(html.slice(textStart, index))
    ) {
      if (inHeading) {
        mainHeading = true;
        mainH1 ||= inH1;
      } else if (
        !inLink &&
        !inSummary &&
        hasWords(html.slice(textStart, index))
      ) {
        mainBody = true;
      }
    }
    if (
      itemHeading !== undefined &&
      templateDepth === 0 &&
      noscriptDepth === 0 &&
      !hidden.inside() &&
      !details.hides()
    ) {
      itemHeading += html.slice(textStart, index);
    }
    textStart = index + match[0].length;
    const end = groups.end?.toLowerCase();
    if (end === "template" && templateDepth > 0) templateDepth -= 1;
    else if (templateDepth === 0) {
      foreign.close(end);
      hidden.close(end);
      inertAttr.close(end);
      details.close(end);
    }
    if (templateDepth === 0 && end !== undefined) {
      if (/^h[1-6]$/.test(end)) {
        inHeading = false;
        inH1 = false;
      }
      if (end === "a") {
        inLink = false;
        if (contactText !== undefined) contactTexts.push(contactText);
        contactText = undefined;
      }
      if (end === "summary") inSummary = false;
      if (end === "nav" && siteNavDepth > 0) siteNavDepth -= 1;
      if (end === "head") inHead = false;
      if (end === "main" && mainDepth > 0) mainDepth -= 1;
      if (end === "noscript" && noscriptDepth > 0) noscriptDepth -= 1;
      if (end === "h3" && itemHeading !== undefined) {
        // 番号だけで項目名のない見出しは項目に数えない (#473)。
        const [, number, name] =
          /^\s*(\d+)\.(.*)$/s.exec(decodeCharRefs(itemHeading)) ?? [];
        // 項目名がゼロ幅スペースだけでも空とする (#495)。
        item = name !== undefined && hasVisibleText(name) ? number : undefined;
        itemHeading = undefined;
      }
      if (section && end === "section") {
        section.depth -= 1;
        if (section.depth === 0) {
          section = undefined;
          item = undefined;
        }
      }
    }
    const tag = groups.tag?.toLowerCase();
    // 中身がテキスト扱いの要素も、自身の id はフラグメントの遷移先になる (#360)。
    // スクリプト有効時、noscript の中の id は文書に現れない (#455)。
    if (
      groups.raw !== undefined &&
      templateDepth === 0 &&
      noscriptDepth === 0
    ) {
      const rawId = parseAttrs(groups.rawAttrs).get("id");
      if (rawId) ids.add(rawId);
    }
    if (tag === undefined) continue;
    // <template> 要素自体は文書に現れるので、深さを増やす前に判定する。
    const inert = templateDepth > 0;
    if (tag === "template") templateDepth += 1;
    const attrs = parseAttrs(groups.attrs);
    // open のない <dialog> は中身ごと表示されないので、hidden と同じに扱う (#483)。
    // popover 属性を持つ要素は、値にも dialog の open にもよらず初期状態で閉じて
    // いる (HTML Standard, popover attribute) (#490)。
    if ((tag === "dialog" && !attrs.has("open")) || attrs.has("popover")) {
      attrs.set("hidden", "");
    }
    // 表示テキストの判定に使う content は未復号で持ち、hasVisibleText で 1 回だけ
    // 復号する (#476)。
    const rawContent = () =>
      parseAttrs(groups.attrs, (raw) => raw).get("content") ?? "";
    const inHidden = hidden.inside();
    const inInert = inertAttr.inside();
    let inClosedDetails = false;
    // template の中身は文書に現れないので、属性の追跡にも数えない。
    if (!inert) {
      const foreignSelfClosing = foreign.selfClosing(tag, groups.attrs);
      foreign.open(tag, foreignSelfClosing);
      hidden.open(tag, attrs, foreignSelfClosing);
      inertAttr.open(tag, attrs, foreignSelfClosing);
      inClosedDetails = details.hides();
      details.open(tag, attrs, /\/\s*$/.test(groups.attrs));
    }
    // スクリプト有効時、noscript の中身は表示されない (#444)。
    const shown =
      noscriptDepth === 0 && !inert && !inHidden && !attrs.has("hidden");
    if (time && !inert && tag === "time") time.depth += 1;
    else if (shown && tag === "time") {
      const date = attrs.get("datetime") ?? "";
      if (isCalendarDate(date)) {
        time = { date, text: "", depth: 1 };
      }
    }
    // <br> は表示を分断する。
    if (time && shown && tag === "br") time.text += "\n";
    if (contactText !== undefined && shown && tag === "br") contactText += "\n";
    if (!inert && /^h[1-6]$/.test(tag)) {
      inHeading = true;
      inH1 = tag === "h1";
    }
    if (!inert && tag === "a") inLink = true;
    if (!inert && tag === "summary") inSummary = true;
    if (!inert && tag === "main") {
      if (mainDepth > 0) mainDepth += 1;
      else if (shown) mainDepth = 1;
    }
    if (!inert && tag === "nav") {
      if (siteNavDepth > 0) siteNavDepth += 1;
      else if (
        shown &&
        (attrs.get("class") ?? "").split(/\s+/).includes("site-nav")
      ) {
        siteNavDepth = 1;
      }
    }
    // inert の部分木と閉じた details の隠れた部分は操作できないので数えない (#570)。
    if (
      siteNavDepth > 0 &&
      shown &&
      !inInert &&
      !attrs.has("inert") &&
      !inClosedDetails &&
      attrs.get("aria-current") === "page"
    ) {
      // download 付きは遷移せず保存するので、件数には数えるが自ページ宛てとは
      // 認めない (#573)。
      currentLinks.push(attrs.has("download") ? undefined : attrs.get("href"));
    }
    // 表示される h1〜h3 だけが項目を区切る (h4 以下は項目内の小見出し)。
    // 項目の見出しは言語セクション内のものだけを読む。
    if (shown && /^h[1-3]$/.test(tag)) {
      item = undefined;
      itemHeading = section && tag === "h3" ? "" : undefined;
    }
    if (!inert && tag === "section") {
      if (section) section.depth += 1;
      else if (attrs.has("lang") && !inHidden && !attrs.has("hidden")) {
        section = { lang: attrs.get("lang").toLowerCase(), depth: 1 };
      }
    }
    if (!inert && tag === "html") rootLang ??= attrs.get("lang");
    const id = attrs.get("id");
    // noscript の中の id は遷移先にしない (#455)。
    const targetable = !inert && noscriptDepth === 0;
    if (id && targetable) ids.add(id);
    // 自身か祖先が hidden (#298) か inert (#330) の main は、スキップ先として
    // 数えない。
    const unreachable =
      inHidden || inInert || attrs.has("hidden") || attrs.has("inert");
    if (id && targetable && tag === "main" && !unreachable) mainIds.add(id);
    if (tag === "meta" && attrs.get("property") === "og:image") {
      ogImages.push(attrs.get("content") ?? "");
      // スクリプト有効時、noscript 内の meta と canonical は働かないので、必須の
      // 判定に数えない (#469)。
      if (!inert) {
        lastOgImage = ogImages.length - 1;
        if (noscriptDepth === 0) {
          hasOgImage = true;
          liveOgImage = lastOgImage;
        }
      }
    }
    if (!inert && tag === "meta") {
      const axis = /^og:image:(width|height)$/.exec(attrs.get("property"))?.[1];
      if (axis) {
        const preceding = noscriptDepth === 0 ? liveOgImage : lastOgImage;
        ogSizes.push({
          axis,
          value: attrs.get("content") ?? "",
          // og:image より前の指定は最初の画像のものとして扱う。
          image: Math.max(preceding, 0),
        });
      }
    }
    if (
      !inert &&
      noscriptDepth === 0 &&
      tag === "meta" &&
      attrs.get("property") === "og:url"
    ) {
      ogUrls.push(attrs.get("content") ?? "");
    }
    if (
      !inert &&
      noscriptDepth === 0 &&
      tag === "meta" &&
      OG_TEXT_PROPERTIES.includes(attrs.get("property"))
    ) {
      const property = attrs.get("property");
      ogTexts.push({ property, content: rawContent() });
    }
    if (!inert) {
      if (tag === "head") inHead = true;
      if (tag === "body") inHead = false;
      // noscript の中身はテキストなので入れ子にならず、最初の終了タグで閉じる (#522)。
      if (tag === "noscript") noscriptDepth = 1;
    }
    if (
      !inert &&
      inHead &&
      noscriptDepth === 0 &&
      tag === "meta" &&
      attrs.get("name")?.toLowerCase() === "description"
    ) {
      metaDescriptions.push(rawContent());
    }
    // スクリプト有効時、noscript 内の viewport は適用されない (#456)。
    if (
      !inert &&
      noscriptDepth === 0 &&
      tag === "meta" &&
      attrs.get("name")?.toLowerCase() === "viewport"
    ) {
      viewports.push(attrs.get("content") ?? "");
    }
    // none は noindex, nofollow と同じ意味。
    if (
      !inert &&
      tag === "meta" &&
      attrs.get("name")?.toLowerCase() === "robots"
    ) {
      const rules = (attrs.get("content") ?? "").toLowerCase().split(",");
      const isNoindex = rules.some((r) =>
        ["noindex", "none"].includes(r.trim())
      );
      anyNoindex ||= isNoindex;
      // 404 に必須の noindex は noscript の外にあるものだけを数える (#469)。
      // noindex の禁止は、noscript 内の指定も失敗にする。
      noindex ||= isNoindex && noscriptDepth === 0;
    }
    if (tag === "link") {
      const rels = (attrs.get("rel") ?? "").toLowerCase().split(/\s+/);
      // rel は順序のないトークン集合なので、stylesheet を含めばそれを優先する。
      const rel = rels.includes("stylesheet")
        ? "stylesheet"
        : rels.find((r) => ASSET_RELS.has(r));
      const offScreen = neverMatchesScreen(attrs.get("media"));
      const href = attrs.get("href") ?? "";
      if (!inert && noscriptDepth === 0 && rels.includes("canonical")) {
        canonicals.push(href);
      }
      // disabled の stylesheet は読み込まれない (HTML Standard, link 要素) (#316)。
      const disabled = attrs.has("disabled");
      const sizes = attrs.get("sizes");
      if (rel) {
        // スクリプト有効時、noscript 内の link は適用されない (#417)。
        const inNoscript = noscriptDepth > 0;
        assets.push({
          rel,
          rels,
          href,
          sizes,
          inert,
          offScreen,
          disabled,
          inNoscript,
        });
      }
    }
    if (tag !== "a" && tag !== "area" && tag !== "base") continue;
    // href のない base も target の既定値になる。noscript の中は働かない (#489)。
    if (tag === "base" && !inert && noscriptDepth === 0) {
      baseTarget ??= attrs.get("target");
    }
    const href = attrs.get("href");
    if (href === undefined) continue;
    if (tag === "base") {
      // template・noscript の中の base は文書の base URL にならない (#522)。
      if (!inert && noscriptDepth === 0) base ??= href;
      continue;
    }
    links.push(href);
    // 操作できないリンクでも本文は読めるので、表示されるものはすべて照合する。
    if (tag === "a" && shown && isContactMailto(href)) contactText = "";
    // inert のリンクは操作できない。area は void なので自身の hidden / inert も
    // 併せて見る (#322, #328)。負の tabindex のリンクは Tab の順次フォーカスで
    // 選べない (#350, #370)。閉じた details の隠れた部分のリンクも初期表示では
    // 操作できない (#404)。
    // noscript の中はスクリプト有効時に表示されない (#417)。
    const unusable =
      noscriptDepth > 0 ||
      inClosedDetails ||
      inHidden ||
      inInert ||
      attrs.has("hidden") ||
      attrs.has("inert") ||
      NEGATIVE_INTEGER.test(attrs.get("tabindex") ?? "");
    if (!inert && !unusable) {
      // download 付きは遷移せず保存するので、必須の遷移導線に数えない (#454)。
      if (!attrs.has("download")) usableLinks.push(href);
      if (isContactMailto(href)) {
        hasContactLink = true;
        if (section) contactLangs.add(section.lang);
      }
    }
    const classes = (attrs.get("class") ?? "").split(/\s+/);
    if (!inert && classes.includes("skip-link") && href.startsWith("#")) {
      skipTargets.push(href);
      // download 付きは本文へ移動せず保存するので、必須の導線に数えない (#468)。
      // target=_blank は別タブで開くので、表示中の文書の本文へは移動しない (#482)。
      if (!unusable && !attrs.has("download")) {
        skipCandidates.push({ href, target: attrs.get("target") });
      }
    }
  }
  // 終了タグのないリンクは、文書の末尾まで本文が続く。
  if (contactText !== undefined) {
    const shownTail =
      templateDepth === 0 && noscriptDepth === 0 && !hidden.inside();
    contactTexts.push(
      shownTail
        ? contactText + decodeCharRefs(html.slice(textStart))
        : contactText
    );
  }
  // base はリンクより後ろにあっても効くので、走査し終えてから判定する (#489)。
  // 同じ文書にとどまるのは未指定・空・_self・_parent・_top だけ。_blank や名前付きの
  // target は別の閲覧先へ開くので、本文へ移動する導線に数えない (#482, #489, #496)。
  const usableSkipTargets = skipCandidates
    .filter(({ target }) =>
      SAME_DOCUMENT_TARGETS.has((target ?? baseTarget ?? "").toLowerCase())
    )
    .map(({ href }) => href);
  return {
    base,
    links,
    usableLinks,
    skipTargets,
    usableSkipTargets,
    ids,
    mainIds,
    ogImages,
    hasOgImage,
    ogSizes,
    hasContactLink,
    contactTexts,
    noindex,
    anyNoindex,
    viewports,
    canonicals,
    ogUrls,
    ogTexts,
    metaDescriptions,
    assets,
    bodyLangs,
    bodyItems,
    contactLangs,
    hasDate,
    rootLang,
    mainHeading,
    mainH1,
    mainBody,
    currentLinks,
  };
}

// ブラウザはフラグメントそのまま、次にパーセント復号した値で id を探す。
function hasTarget(ids, href) {
  const fragment = href.slice(1);
  if (ids.has(fragment)) return true;
  try {
    return ids.has(decodeURIComponent(fragment));
  } catch {
    return false;
  }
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

// 画像やサイトマップの URL はファイルそのものを指すので、.html や index.html の
// 補完はしない。戻り値は欠落内容。外部オリジンか実在すれば null。
function missingFile(distDir, siteOrigin, pageUrl, content) {
  let url;
  let pathname;
  try {
    if (content === "") throw new Error("空の URL");
    url = new URL(content, pageUrl);
    if (url.origin !== siteOrigin) return null;
    pathname = decodeURIComponent(url.pathname);
    if (pathname.includes("\0")) throw new Error("NUL を含むパス");
  } catch {
    return "(解釈できない URL)";
  }
  const path = join(distDir, pathname);
  if (isInside(distDir, path) && isFile(path)) return null;
  return relative(distDir, path).split(sep).join("/");
}

// og:image は HTTP か HTTPS で取得できる URL でなければ共有先に届かない (#413)。
// file: などはオリジンが不透明になり、同一オリジンの検査を素通りするので先に
// スキームを確認する。解釈できない URL は missingFile が報告する。
function nonHttpImageUrl(pageUrl, content) {
  if (!URL.canParse(content, pageUrl)) return null;
  const { protocol } = new URL(content, pageUrl);
  return protocol === "http:" || protocol === "https:"
    ? null
    : "HTTP または HTTPS の URL";
}

const PNG_SIGNATURE = Buffer.from("89504e470d0a1a0a", "hex");
// カラータイプごとの 1 画素のチャンネル数 (W3C PNG, IHDR)。
const PNG_CHANNELS = new Map([
  [0, 1],
  [2, 3],
  [3, 1],
  [4, 2],
  [6, 4],
]);

// Adam7 の 7 パス [x 開始, y 開始, x 間隔, y 間隔] (W3C PNG, 8.2)。
const ADAM7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
];

// 画素データを展開でき、IHDR の寸法ぶんあるか (#407)。
function hasPixels(header, data) {
  const width = header.readUInt32BE(0);
  const height = header.readUInt32BE(4);
  const [depth, colorType] = [header[8], header[9]];
  const channels = PNG_CHANNELS.get(colorType);
  if (width === 0 || height === 0 || channels === undefined) return false;
  let size;
  try {
    size = inflateSync(data).length;
  } catch {
    return false;
  }
  // 各走査線はフィルタ種別の 1 バイトで始まる。
  const rows = (w, h) => h * (1 + Math.ceil((w * channels * depth) / 8));
  if (header[12] === 0) return size === rows(width, height);
  // インターレース方式は 0 (なし) と 1 (Adam7) だけが定義されている。
  if (header[12] !== 1) return false;
  let expected = 0;
  for (const [x, y, dx, dy] of ADAM7) {
    // 画素のないパスにはデータも走査線も存在しない。
    if (width <= x || height <= y) continue;
    expected += rows(Math.ceil((width - x) / dx), Math.ceil((height - y) / dy));
  }
  return size === expected;
}

// IHDR から IEND までのチャンクが欠けず壊れず、画素データがある PNG か (#351)。
function isReadablePng(buffer) {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return false;
  let header;
  const data = [];
  // チャンクは長さ 4 + 種別 4 + データ + CRC 4 バイト。
  for (let at = 8; at + 12 <= buffer.length; ) {
    const end = at + 8 + buffer.readUInt32BE(at);
    if (end + 4 > buffer.length) return false;
    if (crc32(buffer.subarray(at + 4, end)) !== buffer.readUInt32BE(end)) {
      return false;
    }
    const type = buffer.toString("latin1", at + 4, at + 8);
    const body = buffer.subarray(at + 8, end);
    if (header === undefined) {
      if (type !== "IHDR" || body.length !== 13) return false;
      header = body;
    } else if (type === "IDAT") data.push(body);
    else if (type === "IEND") return hasPixels(header, Buffer.concat(data));
    at = end + 4;
  }
  return false;
}

// 同一オリジンの og:image が画像でないファイル (ページの HTML など) を指して
// いないか (#341)。拡張子ではなく内容で判定する。共有画像の形式は PNG だけを
// サポートし、画像として読み取れることを確認する (#351)。実在の確認は
// missingFile が先に行う。戻り値は不備の内容。外部オリジンか PNG なら null。
function nonImageFile(distDir, siteOrigin, pageUrl, content) {
  const url = new URL(content, pageUrl);
  if (url.origin !== siteOrigin) return null;
  const path = join(distDir, decodeURIComponent(url.pathname));
  if (isReadablePng(readFileSync(path))) return null;
  return `${relative(distDir, path).split(sep).join("/")} の画像データ`;
}

// 同一オリジンの og:image の実寸と食い違う og:image:width / height (#362)。
// 寸法は IHDR の先頭 8 バイト (W3C PNG)。nonImageFile で確認した後に呼ぶ。
function wrongImageSizes(distDir, siteOrigin, pageUrl, content, sizes) {
  const url = new URL(content, pageUrl);
  if (url.origin !== siteOrigin) return [];
  const path = join(distDir, decodeURIComponent(url.pathname));
  const png = readFileSync(path);
  const actual = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
  const name = relative(distDir, path).split(sep).join("/");
  return sizes
    .filter(({ axis, value }) => value !== String(actual[axis]))
    .map(
      ({ axis, value }) =>
        `og:image:${axis}="${actual[axis]}" (${name} の実寸。指定値は "${value}")`
    );
}

const XML_TOKEN =
  /<!--(?:(?!--)[\s\S])*-->|<\?[\s\S]*?\?>|<!\[CDATA\[(?<cdata>[\s\S]*?)\]\]>|<\/(?<close>[A-Za-z_:][\w.:-]*)\s*>|<(?<open>[A-Za-z_:][\w.:-]*)(?<attrs>(?:\s+[A-Za-z_:][\w.:-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(?<empty>\/?)>|(?<text>[^<]+)/y;
const XML_ENTITY = /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([\da-fA-F]+));/g;
// 既定の名前空間の宣言。他の属性値の中の "xmlns=" を拾わないよう属性順に読む。
const XML_ATTR = /([A-Za-z_:][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
// sitemaps.org のプロトコルが定める名前空間。
const SITEMAP_NS = "http://www.sitemaps.org/schemas/sitemap/0.9";
const SVG_NS = "http://www.w3.org/2000/svg";
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function decodeEntities(text) {
  return text.replace(XML_ENTITY, (_, name, dec, hex) => {
    if (name) return NAMED[name];
    return String.fromCodePoint(Number.parseInt(dec ?? hex, dec ? 10 : 16));
  });
}

// すべての & が定義済みの実体参照か範囲内の文字参照なら true。
function hasValidReferences(text) {
  if (text.replace(XML_ENTITY, "").includes("&")) return false;
  try {
    decodeEntities(text);
    return true;
  } catch {
    return false; // 範囲外の文字参照
  }
}

// サイトマップに必要な範囲の整形式チェック (DOCTYPE は非対応)。
// 戻り値はルート要素 { name, ns, children, text }。整形式でなければ null。
// ns は既定の名前空間で、接頭辞付きの名前は解決しない。
function parseXml(source) {
  // 先頭の BOM は読み飛ばす。
  const xml = source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
  const document = { children: [], text: "" };
  const stack = [document];
  const token = new RegExp(XML_TOKEN);
  while (token.lastIndex < xml.length) {
    const match = token.exec(xml);
    if (match === null) return null;
    const { cdata, close, open, attrs, empty, text } = match.groups;
    const parent = stack.at(-1);
    if (open !== undefined) {
      const list = [...attrs.matchAll(XML_ATTR)];
      // 同じ開始タグ内の同名属性は整形式でない (XML 1.0 の Unique Att Spec)。
      if (new Set(list.map((a) => a[1])).size !== list.length) return null;
      // 属性値の実体参照も本文と同じ基準で検証する。
      if (list.some((a) => !hasValidReferences(a[2] ?? a[3]))) return null;
      const xmlns = list.find((a) => a[1] === "xmlns");
      const ns = xmlns ? (xmlns[2] ?? xmlns[3]) : parent.ns;
      const element = { name: open, ns, children: [], text: "" };
      parent.children.push(element);
      if (!empty) stack.push(element);
    } else if (close !== undefined) {
      if (stack.length === 1 || parent.name !== close) return null;
      stack.pop();
    } else if (cdata !== undefined) {
      if (stack.length === 1) return null;
      parent.text += cdata;
    } else if (text !== undefined) {
      if (stack.length === 1 && text.trim() !== "") return null;
      if (!hasValidReferences(text)) return null;
      parent.text += decodeEntities(text);
    }
  }
  if (stack.length !== 1 || document.children.length !== 1) return null;
  return document.children[0];
}

function isSitemapElement(element, name) {
  return element?.name === name && element.ns === SITEMAP_NS;
}

// root 直下の entry 要素が持つ <loc> の値。
function locs(root, entry) {
  return root.children
    .filter((child) => isSitemapElement(child, entry))
    .flatMap((child) =>
      child.children.filter((c) => isSitemapElement(c, "loc"))
    )
    .map((loc) => loc.text.trim());
}

// root 直下の entry 要素は <loc> をちょうど 1 つ持つ (sitemaps.org) (#394)。
// locs は平坦に集めるので、欠落と重複はここで報告する。
function wrongLocCounts(source, root, entry) {
  return root.children
    .filter((child) => isSitemapElement(child, entry))
    .filter(
      (child) =>
        child.children.filter((c) => isSitemapElement(c, "loc")).length !== 1
    )
    .map(() => ({ source, expected: `<${entry}> ごとに 1 つの <loc>` }));
}

// ページの URL は candidates の規則で解決する。戻り値は欠落内容。
// 外部オリジンか実在すれば null。
function missingPage(distDir, siteOrigin, baseHref, href) {
  let url;
  let pathname;
  try {
    url = new URL(href, baseHref);
    if (url.origin !== siteOrigin) return null;
    pathname = decodeURIComponent(url.pathname);
    if (pathname.includes("\0")) throw new Error("NUL を含むパス");
  } catch {
    return "(解釈できない URL)";
  }
  const paths = candidates(distDir, pathname);
  if (paths.some((p) => isInside(distDir, p) && isFile(p))) return null;
  return paths
    .map((p) => relative(distDir, p).split(sep).join("/"))
    .join(" / ");
}

// 空と "top" は id がなくても文書の先頭を指す (HTML Standard)。
function isDocumentTop(fragment) {
  // "top" はパーセント復号後の値でも比較する (HTML Standard)。t / o / p の符号化
  // だけを戻せば判定できるので、不正な符号化があっても例外は起きない。
  const decoded = fragment.replace(/%([57]4|[46]f|[57]0)/gi, (_, hex) =>
    String.fromCharCode(Number.parseInt(hex, 16))
  );
  return decoded === "" || decoded.toLowerCase() === "top";
}

// 同一オリジンの HTML を指すリンクのフラグメントに対応する id が遷移先にあるか
// (#360)。実在を missingPage で確認した後に呼ぶ。戻り値は欠落内容。問題がなければ
// null。
function missingAnchor(distDir, siteOrigin, baseHref, href) {
  const url = new URL(href, baseHref);
  const fragment = url.hash.slice(1);
  if (url.origin !== siteOrigin || isDocumentTop(fragment)) return null;
  const path = candidates(distDir, decodeURIComponent(url.pathname)).find(
    (p) => isInside(distDir, p) && isFile(p)
  );
  if (!path.endsWith(".html")) return null;
  const { ids } = findLinks(readFileSync(path, "utf8"));
  if (hasTarget(ids, url.hash)) return null;
  const name = relative(distDir, path).split(sep).join("/");
  return `${name} の id="${fragment}"`;
}

// 同一オリジンの掲載先の成果物が noindex 必須のページ (404) か (#352)。
// 実在を missingPage で確認した後に呼ぶ。
function isNoindexPage(distDir, siteOrigin, loc) {
  const url = new URL(loc);
  if (url.origin !== siteOrigin) return false;
  const path = candidates(distDir, decodeURIComponent(url.pathname)).find(
    isFile
  );
  return (
    NOINDEX_PAGES.get(relative(distDir, path).split(sep).join("/")) === true
  );
}

// 同一オリジンのアイコンが、拡張子ではなく内容で rel ごとの形式か (#357)。
// favicon は SVG、Apple Touch Icon は PNG だけをサポートする。実在の確認は
// missingFile が先に行う。Apple Touch Icon に sizes があれば、PNG の実寸と一致する
// ことも確認する (#366)。戻り値は不備の内容。外部オリジンか問題がなければ null。
function wrongIconFile(distDir, siteOrigin, pageUrl, rels, href, sizes) {
  const url = new URL(href, pageUrl);
  if (url.origin !== siteOrigin) return null;
  const path = join(distDir, decodeURIComponent(url.pathname));
  const name = relative(distDir, path).split(sep).join("/");
  if (rels.includes("apple-touch-icon")) {
    const png = readFileSync(path);
    if (!isReadablePng(png)) return `${name} の PNG データ`;
    if (sizes === undefined) return null;
    // 寸法は IHDR の先頭 8 バイト。sizes の "x" は大文字も使える (HTML Standard)。
    const actual = `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
    // sizes は空白区切りの集合なので、いずれかが実寸なら一致とみなす。
    return sizes.toLowerCase().split(/\s+/).includes(actual)
      ? null
      : `sizes="${actual}" (${name} の実寸。指定値は "${sizes}")`;
  }
  if (!rels.includes("icon")) return null;
  const root = parseXml(readFileSync(path, "utf8"));
  const isSvg = root?.name === "svg" && root.ns === SVG_NS;
  return isSvg ? null : `${name} の SVG データ`;
}

// 同一オリジンの掲載先の成果物が HTML でないか (画像などはページではない) (#379)。
// 実在を missingPage で確認した後に呼ぶ。
function isNonHtmlTarget(distDir, siteOrigin, loc) {
  const url = new URL(loc);
  if (url.origin !== siteOrigin) return false;
  const path = candidates(distDir, decodeURIComponent(url.pathname)).find(
    isFile
  );
  return !path.endsWith(".html");
}

// urlset の <loc> (ページ URL) を照合し、掲載された URL を listed に集める
// (#283, #286)。
function brokenPages(distDir, siteOrigin, source, root, listed) {
  const broken = wrongLocCounts(source, root, "url");
  for (const loc of locs(root, "url")) {
    listed.add(loc);
    // 掲載先は完全な URL で書く (sitemaps.org) ので base なしで解釈する。
    const expected = missingPage(distDir, siteOrigin, undefined, loc);
    if (expected !== null) broken.push({ source, sitemap: loc, expected });
    else if (isNonHtmlTarget(distDir, siteOrigin, loc)) {
      broken.push({ source, sitemap: loc, expected: "HTML のページ" });
    } else if (isNoindexPage(distDir, siteOrigin, loc)) {
      broken.push({
        source,
        sitemap: loc,
        noindexPage: true,
        expected: "noindex でないページの掲載",
      });
    }
  }
  return broken;
}

function readSitemap(distDir, url) {
  const source = decodeURIComponent(url.pathname).slice(1);
  return {
    source,
    root: parseXml(readFileSync(join(distDir, source), "utf8")),
  };
}

// robots.txt の同一オリジンの Sitemap と、sitemap index が参照する XML を検証する
// (#272)。sitemap index は入れ子にできないので 1 段だけたどる (sitemaps.org)。
function brokenSitemaps(distDir, siteOrigin, requireSitemap) {
  const robots = join(distDir, "robots.txt");
  const missingDecl = {
    source: "robots.txt",
    expected: "同一オリジンの Sitemap 行",
  };
  if (!isFile(robots)) return requireSitemap ? [missingDecl] : [];
  const broken = [];
  const listed = new Set();
  let declaresOwn = false;
  const robotsUrl = new URL("/robots.txt", siteOrigin);
  const declared = readFileSync(robots, "utf8").matchAll(
    /^[ \t]*sitemap[ \t]*:[ \t]*([^\s#]*)/gim
  );
  for (const [, sitemap] of declared) {
    // Sitemap の値は完全な URL で書く (sitemaps.org) ので、相対指定は数えない。
    if (URL.canParse(sitemap) && new URL(sitemap).origin === siteOrigin) {
      declaresOwn = true;
    }
    const expected = missingFile(distDir, siteOrigin, robotsUrl, sitemap);
    if (expected !== null) {
      broken.push({ source: "robots.txt", sitemap, expected });
      continue;
    }
    const url = new URL(sitemap, robotsUrl);
    if (url.origin !== siteOrigin) continue;
    const { source, root } = readSitemap(distDir, url);
    if (isSitemapElement(root, "urlset")) {
      broken.push(...brokenPages(distDir, siteOrigin, source, root, listed));
      continue;
    }
    if (!isSitemapElement(root, "sitemapindex")) {
      broken.push({ source, expected: "XML の urlset か sitemapindex" });
      continue;
    }
    broken.push(...wrongLocCounts(source, root, "sitemap"));
    for (const loc of locs(root, "sitemap")) {
      // 子サイトマップも完全な URL で書く (sitemaps.org) ので base なしで解釈する (#383)。
      const missing = missingFile(distDir, siteOrigin, undefined, loc);
      if (missing !== null) {
        broken.push({ source, sitemap: loc, expected: missing });
        continue;
      }
      const childUrl = new URL(loc);
      if (childUrl.origin !== siteOrigin) continue;
      const child = readSitemap(distDir, childUrl);
      if (!isSitemapElement(child.root, "urlset")) {
        broken.push({ source: child.source, expected: "XML の urlset" });
        continue;
      }
      broken.push(
        ...brokenPages(distDir, siteOrigin, child.source, child.root, listed)
      );
    }
  }
  if (!requireSitemap) return broken;
  // 宣言自体がなければ掲載先を集められないので、宣言の欠落だけを報告する。
  if (!declaresOwn) return [...broken, missingDecl];
  for (const page of REQUIRED_PAGES) {
    // canonical と同じ完全な URL だけを数え、クエリやフラグメント付きの別 URL は
    // 正規 URL の掲載とみなさない (#445)。
    if (listed.has(new URL(page, siteOrigin).href)) continue;
    broken.push({ source: "robots.txt", expected: `サイトマップの ${page}` });
  }
  return broken;
}

// このビルドが CSS を出力するのは .css ファイルだけなので、画像などを指す
// stylesheet の link は数えない (#323)。
function isOwnCss(siteOrigin, baseHref, href) {
  if (!URL.canParse(href, baseHref)) return false;
  const { origin, pathname } = new URL(href, baseHref);
  return origin === siteOrigin && pathname.endsWith(".css");
}

// 空白とコメントしかない CSS は、適用しても何も変わらない (#371)。
// 参照切れは呼び出し側が先に報告するので、参照先は実在する前提。
function isEmptyCss(distDir, baseHref, href) {
  const { pathname } = new URL(href, baseHref);
  const css = readFileSync(join(distDir, decodeURIComponent(pathname)), "utf8");
  return css.replace(/\/\*[\s\S]*?(\*\/|$)/g, "").trim() === "";
}

// robots.txt の User-agent: * 向けの allow / disallow 規則。同じ指定のグループは
// 結合し、空の値は規則にしない (RFC 9309 §2.2)。
function wildcardRules(text) {
  const rules = [];
  let agents = [];
  let inRules = false;
  for (const line of text.split(/\r\n|\r|\n/)) {
    const match = /^([^:]*):(.*)$/.exec(line.replace(/#.*/, ""));
    if (match === null) continue;
    const key = match[1].trim().toLowerCase();
    // 区切りの空白は SP と HTAB だけで、U+00A0 などは値の一部 (RFC 9309 §2.2)。
    const value = match[2].replace(/^[ \t]+|[ \t]+$/g, "");
    if (key === "user-agent") {
      if (inRules) agents = [];
      inRules = false;
      agents.push(value);
    } else if (key === "allow" || key === "disallow") {
      inRules = true;
      if (value !== "" && agents.includes("*")) {
        rules.push({
          allow: key === "allow",
          path: value,
          pattern: decodeUnreserved(value),
        });
      }
    }
  }
  return rules;
}

// 非予約 ASCII のパーセント符号化は元の文字と同じ扱いにする (RFC 9309 §2.2.2)。
// 予約文字 (%2A、%24、%2F など) は復号せず、パターンの特殊文字と区別する。
function decodeUnreserved(value) {
  return value.replace(/%([0-9a-f]{2})/gi, (encoded, hex) => {
    const char = String.fromCharCode(Number.parseInt(hex, 16));
    return /[A-Za-z0-9._~-]/.test(char) ? char : encoded;
  });
}

// "*" は任意の文字列、末尾の "$" はパスの終端 (RFC 9309 §2.2.3)。
function matchesRule(pattern, path) {
  const anchored = pattern.endsWith("$");
  const source = (anchored ? pattern.slice(0, -1) : pattern)
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}${anchored ? "$" : ""}`).test(path);
}

// 必須ページのクロールが全クローラ向けの規則で拒否されていないか (#346)。
// 最も長く一致する規則が勝ち、同じ長さなら allow が勝つ (RFC 9309 §2.2.2)。
function blockedPages(distDir) {
  const robots = join(distDir, "robots.txt");
  if (!isFile(robots)) return [];
  const rules = wildcardRules(readFileSync(robots, "utf8"));
  return REQUIRED_PAGES.flatMap((page) => {
    const [winner] = rules
      .filter(({ pattern }) => matchesRule(pattern, page))
      .sort((a, b) => b.pattern.length - a.pattern.length || b.allow - a.allow);
    if (winner === undefined || winner.allow) return [];
    return [
      {
        source: "robots.txt",
        disallow: winner.path,
        expected: `${page} のクロール許可`,
      },
    ];
  });
}

// 戻り値は { count: 検査した HTML 数,broken: [{ source, href, expected }] }。
// サイトマップの欠落は { source, sitemap, expected }、
// robots.txt の宣言自体の欠落は { source: "robots.txt", expected }。
// XML として読めないサイトマップは { source, expected }。
// 必須ページのクロール拒否は { source: "robots.txt", disallow, expected }。
// 404.html ファイル自体の欠落も { source, expected }。
// og:image の欠落は { source, ogImage, expected }、
// アイコン・スタイルシートの欠落は { source, rel, href, expected }、
// アイコン・スタイルシートの内容の不備は { source, rel, href, badContent, expected }、
// スキップリンク・スタイルシートの link・og:image の meta 自体の欠落は
// { source, expected }。canonical と og:url の欠落・不一致も { source, expected }。
// og:title と og:description の欠落・空値も { source, expected }。
export function checkInternalLinks(
  distDir,
  siteOrigin,
  {
    requireSkipLink = true,
    requireSitemap = true,
    requireStylesheet = true,
    requireOgImage = true,
    requireRobots = true,
    requireNotFoundPage = true,
    requireCanonical = true,
    requireContactLink = true,
    requireLangSections = true,
    requirePolicyItems = true,
    requirePrivacyLink = true,
    requireHomeLink = true,
    requirePolicyDate = true,
    requireIcons = true,
    requireRootLang = true,
    requireOgText = true,
    requireViewport = true,
    requireMetaDescription = true,
    requireNotFoundBody = true,
    requireMainH1 = true,
    requireAriaCurrent = true,
  } = {}
) {
  const broken = [];
  let count = 0;
  for (const file of htmlFiles(distDir)) {
    count += 1;
    const source = relative(distDir, file).split(sep).join("/");
    const pageUrl = new URL(
      source.replace(/(^|\/)index\.html$/, "$1"),
      `${siteOrigin}/`
    );
    const {
      base,
      links,
      usableLinks,
      skipTargets,
      usableSkipTargets,
      ids,
      mainIds,
      ogImages,
      hasOgImage,
      ogSizes,
      hasContactLink,
      contactTexts,
      noindex,
      anyNoindex,
      viewports,
      canonicals,
      ogUrls,
      ogTexts,
      metaDescriptions,
      assets,
      bodyLangs,
      bodyItems,
      contactLangs,
      hasDate,
      rootLang,
      mainHeading,
      mainH1,
      mainBody,
      currentLinks,
    } = findLinks(readFileSync(file, "utf8"));
    if (requireMainH1 && CANONICAL_PAGES.has(source) && !mainH1) {
      broken.push({ source, expected: "<main> 内の空でない h1" });
    }
    if (
      requireNotFoundBody &&
      source === "404.html" &&
      !(mainHeading && mainBody)
    ) {
      broken.push({ source, expected: "<main> 内の空でない見出しと本文" });
    }
    // 対象は共有レイアウトの 3 ページ。言語タグは大文字小文字を区別しない
    // (RFC 5646 §2.1.1)。
    if (
      requireRootLang &&
      NOINDEX_PAGES.has(source) &&
      rootLang?.toLowerCase() !== "ja"
    ) {
      broken.push({ source, expected: '<html lang="ja">' });
    }
    // 重複した指定はどれが使われても端末幅になることを求める (#387)。
    if (
      requireViewport &&
      NOINDEX_PAGES.has(source) &&
      !(viewports.length > 0 && viewports.every(isDeviceWidth))
    ) {
      broken.push({
        source,
        expected: "width=device-width の viewport の meta タグ",
      });
    }
    // 拡大の制限は重複した指定のどれか 1 つにあれば失敗にする (#412)。
    if (
      requireViewport &&
      NOINDEX_PAGES.has(source) &&
      viewports.some(isZoomRestricted)
    ) {
      broken.push({
        source,
        expected: "拡大を制限しない viewport の meta タグ",
      });
    }
    if (requirePolicyDate && source === "privacy/index.html" && !hasDate) {
      broken.push({ source, expected: "最終更新日の <time datetime>" });
    }
    // 404 は任意の URL で表示されるので、導線と CSS・アイコンは深いパスを基準に
    // 解決する (#374, #382, #386)。スキップリンク (#393) とその他のリンク (#450)
    // も同じ。
    const displayUrl =
      source === "404.html" ? new URL("/x".repeat(32), siteOrigin) : pageUrl;
    const displayFrom = baseUrl(base, displayUrl);
    if (
      requireSkipLink &&
      !usableSkipTargets.some(
        (h) => isSamePage(displayUrl, displayFrom, h) && hasTarget(mainIds, h)
      )
    ) {
      broken.push({ source, expected: "<main> へのスキップリンク" });
    }
    if (requireOgImage && !hasOgImage) {
      broken.push({ source, expected: "og:image の meta タグ" });
    }
    if (requireContactLink && source === "index.html" && !hasContactLink) {
      broken.push({
        source,
        expected: `mailto:${CONTACT_ADDRESS} の問い合わせリンク`,
      });
    }
    if (requireContactLink && CANONICAL_PAGES.has(source)) {
      for (const address of contactTexts.flatMap(wrongAddresses)) {
        broken.push({
          source,
          expected: `問い合わせリンクの表示アドレス ${CONTACT_ADDRESS} (表示: ${address})`,
        });
      }
    }
    if (requireLangSections && source === "privacy/index.html") {
      for (const lang of POLICY_LANGS) {
        if (bodyLangs.has(lang)) continue;
        broken.push({
          source,
          expected: `本文を持つ <section lang="${lang}">`,
        });
      }
    }
    // セクション自体の欠落は上で報告するので、本文がある言語の項目だけを見る。
    if (
      requireLangSections &&
      requirePolicyItems &&
      source === "privacy/index.html"
    ) {
      for (const lang of POLICY_LANGS.filter((l) => bodyLangs.has(l))) {
        for (const number of POLICY_ITEMS) {
          if (bodyItems.has(`${lang}:${number}`)) continue;
          broken.push({
            source,
            expected: `<section lang="${lang}"> の項目 ${number} の見出し (h3) と本文`,
          });
        }
      }
    }
    // 言語ごとの窓口は、言語セクションと問い合わせ先の両方が必須のときに検査する。
    if (
      requireContactLink &&
      requireLangSections &&
      source === "privacy/index.html"
    ) {
      for (const lang of POLICY_LANGS) {
        if (contactLangs.has(lang)) continue;
        broken.push({
          source,
          expected: `<section lang="${lang}"> 内の mailto:${CONTACT_ADDRESS} の問い合わせリンク`,
        });
      }
    }
    const wantsNoindex = NOINDEX_PAGES.get(source);
    if (
      requireRobots &&
      wantsNoindex !== undefined &&
      wantsNoindex !== (wantsNoindex ? noindex : anyNoindex)
    ) {
      const expected = wantsNoindex
        ? "noindex の robots meta タグ"
        : "noindex のない robots meta タグ";
      broken.push({ source, expected });
    }
    if (requireCanonical && CANONICAL_PAGES.has(source)) {
      for (const [tag, values] of [
        ["canonical の link タグ", canonicals],
        ["og:url の meta タグ", ogUrls],
      ]) {
        if (values.length > 0 && values.every((v) => v === pageUrl.href)) {
          continue;
        }
        broken.push({ source, expected: `${pageUrl.href} を指す ${tag}` });
      }
    }
    if (requireOgText && CANONICAL_PAGES.has(source)) {
      for (const property of OG_TEXT_PROPERTIES) {
        const values = ogTexts.filter((m) => m.property === property);
        if (
          values.length > 0 &&
          values.every((m) => hasVisibleText(m.content))
        ) {
          continue;
        }
        broken.push({ source, expected: `空でない ${property} の meta タグ` });
      }
    }
    if (
      requireMetaDescription &&
      CANONICAL_PAGES.has(source) &&
      !(
        metaDescriptions.length > 0 &&
        metaDescriptions.every((c) => hasVisibleText(c))
      )
    ) {
      broken.push({
        source,
        expected: '空でない name="description" の meta タグ',
      });
    }
    for (const [image, ogImage] of ogImages.entries()) {
      const expected =
        nonHttpImageUrl(displayUrl, ogImage) ??
        missingFile(distDir, siteOrigin, displayUrl, ogImage) ??
        nonImageFile(distDir, siteOrigin, displayUrl, ogImage);
      if (expected !== null) {
        broken.push({ source, ogImage, expected });
        continue;
      }
      for (const size of wrongImageSizes(
        distDir,
        siteOrigin,
        displayUrl,
        ogImage,
        ogSizes.filter((size) => size.image === image)
      )) {
        broken.push({ source, ogImage, expected: size });
      }
    }
    for (const href of skipTargets) {
      if (hasTarget(ids, href)) continue;
      broken.push({ source, href, expected: `id="${href.slice(1)}"` });
    }
    if (
      requirePrivacyLink &&
      PRIVACY_LINK_PAGES.has(source) &&
      !usableLinks.some((h) => isPrivacyLink(siteOrigin, displayFrom, h))
    ) {
      broken.push({ source, expected: "/privacy/ へのリンク" });
    }
    if (
      requireHomeLink &&
      HOME_LINK_PAGES.has(source) &&
      !usableLinks.some((h) => isHomeLink(siteOrigin, displayFrom, h))
    ) {
      broken.push({ source, expected: "サポートトップ (/) へのリンク" });
    }
    if (requireAriaCurrent && NOINDEX_PAGES.has(source)) {
      // 404 はフッターのどのリンク先でもないので、現在ページの指定を持たない。
      const isSelf = source === "index.html" ? isHomeLink : isPrivacyLink;
      const ok =
        source === "404.html"
          ? currentLinks.length === 0
          : currentLinks.length === 1 &&
            currentLinks[0] !== undefined &&
            isSelf(siteOrigin, displayFrom, currentLinks[0]);
      if (!ok) {
        const expected =
          source === "404.html"
            ? 'site-nav に aria-current="page" がないこと'
            : 'site-nav の自ページへのリンク 1 件だけに aria-current="page"';
        broken.push({ source, expected });
      }
    }
    // 参照先の実在は下の assets の照合が担う。ここではタグの削除を検出する (#282)。
    const hasOwnStylesheet = assets.some(
      ({ rel, rels, href, inert, offScreen, disabled, inNoscript }) =>
        !inert &&
        !inNoscript &&
        !offScreen &&
        !disabled &&
        rel === "stylesheet" &&
        // 代替スタイルシートは選択するまで適用されない (HTML Standard) (#361)。
        !rels.includes("alternate") &&
        isOwnCss(siteOrigin, displayFrom, href)
    );
    if (requireStylesheet && !hasOwnStylesheet) {
      broken.push({ source, expected: "同一オリジンのスタイルシート" });
    }
    // 参照先の実在は下の照合が担う。ここではタグの削除を検出する (#334)。
    for (const required of requireIcons ? REQUIRED_ICON_RELS : []) {
      const hasIcon = assets.some(
        ({ rels, href, inert, inNoscript }) =>
          !inert &&
          !inNoscript &&
          rels.includes(required) &&
          URL.canParse(href, displayFrom) &&
          new URL(href, displayFrom).origin === siteOrigin
      );
      if (hasIcon) continue;
      broken.push({
        source,
        expected: `同一オリジンの rel="${required}" の link`,
      });
    }
    for (const { rel, rels, href, sizes } of assets) {
      const missing = missingFile(distDir, siteOrigin, displayFrom, href);
      if (missing !== null) {
        broken.push({ source, rel, href, expected: missing });
        continue;
      }
      if (rel === "stylesheet") {
        if (
          isOwnCss(siteOrigin, displayFrom, href) &&
          isEmptyCss(distDir, displayFrom, href)
        ) {
          const expected = "CSS の内容";
          broken.push({ source, rel, href, badContent: true, expected });
        }
        continue;
      }
      const expected = wrongIconFile(
        distDir,
        siteOrigin,
        displayFrom,
        rels,
        href,
        sizes
      );
      if (expected !== null) {
        broken.push({ source, rel, href, badContent: true, expected });
      }
    }
    for (const href of links) {
      const samePage = isSamePage(displayUrl, displayFrom, href);
      // 同じページ内のスキップリンクの遷移先は上で報告している。
      if (samePage && skipTargets.includes(href)) continue;
      // 404 の表示 URL には成果物がないので、同じ文書内の遷移はこの文書の id で
      // 照合する。
      if (samePage && source === "404.html") {
        const { hash } = new URL(href, displayFrom);
        if (!isDocumentTop(hash.slice(1)) && !hasTarget(ids, hash)) {
          const expected = `${source} の id="${hash.slice(1)}"`;
          broken.push({ source, href, expected });
        }
        continue;
      }
      const expected = missingPage(distDir, siteOrigin, displayFrom, href);
      if (expected !== null) {
        broken.push({ source, href, expected });
        continue;
      }
      const anchor = missingAnchor(distDir, siteOrigin, displayFrom, href);
      if (anchor !== null) broken.push({ source, href, expected: anchor });
    }
  }
  // 列挙できた HTML の検査だけでは、ページごと消えたことに気づけない (#304)。
  if (requireNotFoundPage && !isFile(join(distDir, "404.html"))) {
    broken.push({ source: "404.html", expected: "404.html ファイル" });
  }
  broken.push(...brokenSitemaps(distDir, siteOrigin, requireSitemap));
  broken.push(...blockedPages(distDir));
  return { count, broken };
}

function main() {
  const { count, broken } = checkInternalLinks(DIST, readSiteOrigin());
  if (count === 0) {
    console.error("dist/ に HTML がありません。先に build を実行してください");
    process.exit(1);
  }
  for (const entry of broken) {
    const { source, rel, href, ogImage, sitemap, disallow, expected } = entry;
    const { noindexPage, badContent } = entry;
    let ref = `リンク切れ href="${href}"`;
    if (href === undefined) ref = "必須要素の不備";
    if (source.endsWith(".xml")) ref = "サイトマップの内容の不備";
    if (source === "robots.txt") ref = "サイトマップ宣言の不備";
    if (rel !== undefined) ref = `rel="${rel}" の参照切れ href="${href}"`;
    if (badContent) ref = `rel="${rel}" の参照先の不備 href="${href}"`;
    if (ogImage !== undefined) {
      ref = `og:image の参照先の不備 content="${ogImage}"`;
    }
    if (sitemap !== undefined) ref = `サイトマップの参照切れ "${sitemap}"`;
    if (noindexPage) ref = `サイトマップに noindex のページを掲載 "${sitemap}"`;
    if (disallow !== undefined) ref = `クロール拒否 "Disallow: ${disallow}"`;
    console.error(`dist/${source}: ${ref} (欠落: ${expected})`);
  }
  if (broken.length > 0) process.exit(1);
  console.log(`内部リンク検査: ${count} ファイル OK`);
}

if (import.meta.main) main();
