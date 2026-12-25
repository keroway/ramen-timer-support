#!/usr/bin/env node
// src/styles/global.css の CTA ボタン背景トークンが、白文字との
// コントラスト比 4.5:1 (WCAG AA) を満たすことを検証する。
// 対象: :root (ライトモード) と @media (prefers-color-scheme: dark) の
// --color-cta-bg / --color-cta-bg-hover。global.css の変更のみで
// 気づかれずに閾値を割り込む再発 (#90) を防ぐ。
// あわせて、var() の参照先が条件なしの :root に定義されていることも検査する (#433)。

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const CSS_PATH = fileURLToPath(
  new URL("../src/styles/global.css", import.meta.url)
);
const MIN_CONTRAST = 4.5;
const TOKENS = ["--color-cta-bg", "--color-cta-bg-hover"];
// 背景トークンを白文字前提で検査しているため、CTA / skip-link の文字色も
// 白であることを前提条件として検証する (#128)。
const WHITE_VALUES = new Set(["#fff", "#ffffff", "white"]);

function relativeLuminance(hex) {
  const channels = [0, 2, 4].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255
  );
  const [r, g, b] = channels.map((v) =>
    v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastWithWhite(hex) {
  return 1.05 / (relativeLuminance(hex) + 0.05);
}

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, "");
}

// カスタムプロパティの宣言を { value, important } で返す。!important は通常宣言より
// 優先し、同じ重要度ならソース順で後勝ち (#173)。
function parseDeclarations(block) {
  const decls = new Map();
  for (const match of stripComments(block).matchAll(
    /(--[\w-]+)\s*:\s*([^;]+)(?:;|$)/g
  )) {
    applyDecl(decls, match[1], {
      value: match[2].replace(/\s*!important\s*$/i, "").trim(),
      important: /!important\s*$/i.test(match[2]),
    });
  }
  return decls;
}

function resolve(decls, value) {
  let current = value;
  const visited = new Set();
  while (current.startsWith("var(")) {
    const name = current.slice(4, -1).trim();
    if (visited.has(name)) {
      throw new Error(
        `カスタムプロパティが循環参照しています: ${[...visited, name].join(" -> ")}`
      );
    }
    visited.add(name);
    if (!decls.has(name)) {
      throw new Error(`未定義のカスタムプロパティを参照しています: ${name}`);
    }
    current = decls.get(name).value;
  }
  if (!/^#[0-9a-fA-F]{6}$/.test(current)) {
    throw new Error(`16進カラー以外は未対応です: ${current}`);
  }
  return current.slice(1);
}

// 波括弧のネストを考慮して { prelude, body } の列を出現順に返す。
// 文字列リテラル ("}" や '{' など) とバックスラッシュエスケープ内の波括弧は
// ブロック境界として数えない (#250)。
function parseBlocks(source) {
  const blocks = [];
  let depth = 0;
  let start = 0;
  let bodyStart = 0;
  let prelude = "";
  for (let i = 0; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "\\") {
      i += source.startsWith("\r\n", i + 1) ? 2 : 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      // 閉じ引用符まで読み飛ばす。未終端の文字列は改行で終わる (CSS の bad-string)。
      // バックスラッシュ + CRLF は 1 つの行継続として消費する。
      for (i += 1; i < source.length; i += 1) {
        const c = source[i];
        if (c === "\\") i += source.startsWith("\r\n", i + 1) ? 2 : 1;
        else if (c === ch || c === "\n") break;
      }
      continue;
    }
    if (ch === "{") {
      if (depth === 0) {
        prelude = source.slice(start, i).trim();
        bodyStart = i + 1;
      }
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ prelude, body: source.slice(bodyStart, i) });
        start = i + 1;
      }
    }
  }
  return blocks;
}

// CSS の at-rule 名・メディア特性・キーワードは大文字小文字を区別しないため /i を付ける (#239)。
const DARK_MEDIA = /^@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)$/i;
const LIGHT_MEDIA = /^@media\s*\(\s*prefers-color-scheme\s*:\s*light\s*\)$/i;

// @media の prelude が指定モードに適用されるか。配色条件のみモードで切り分け、
// それ以外の条件 (幅・印刷など) は呼び出し側が variant として個別に扱う (#143, #151)。
function schemeAppliesTo(prelude, mode) {
  if (DARK_MEDIA.test(prelude)) return mode === "dark";
  if (LIGHT_MEDIA.test(prelude)) return mode === "light";
  return null;
}

// 条件付き at-rule (@media / @supports) か。@supports も条件 variant として扱う (#157)。
function isConditional(prelude) {
  return /^@(?:media|supports)(?![\w-])/i.test(prelude);
}

// 配色条件以外の @media / @supports の入れ子の連なり (外側 -> 内側の prelude 配列) を、
// 途中経路も含めて重複なく集める。入れ子条件は同時成立する経路ごとに別 variant で
// 検査する (#163)。キーは " > " 連結。
function collectConditions(source, chain = [], found = new Map()) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (!isConditional(prelude)) continue;
    const isScheme = DARK_MEDIA.test(prelude) || LIGHT_MEDIA.test(prelude);
    const next = isScheme ? chain : [...chain, prelude];
    if (!isScheme) found.set(next.join(" > "), next);
    collectConditions(body, next, found);
  }
  return found;
}

// 同時に成立させる条件の組み合わせ (variant) を列挙する (#259)。active は成立させる
// 条件経路キー (" > " 連結) の集合で、空 = 条件なし。兄弟の @media / @supports は
// 同時に成立しうるため、全ての部分集合を検査する (親が成立しない入れ子の子は除く)。
// 排他的な条件 (max-width と min-width など) の組み合わせも検査するが、個別の variant も
// 残すので見逃しは増えず、不成立な組み合わせは安全側 (誤検知) に倒れる。
const MAX_CONDITIONS = 10;

function buildVariants(source) {
  const found = [...collectConditions(source).entries()];
  if (found.length > MAX_CONDITIONS) {
    throw new Error(
      `配色以外の @media / @supports が ${MAX_CONDITIONS} 個を超えており、同時成立の組み合わせを検査できません (${found.length} 個)`
    );
  }
  const variants = [];
  for (let mask = 0; mask < 1 << found.length; mask += 1) {
    const active = new Set(
      found.filter((_, i) => mask & (1 << i)).map(([key]) => key)
    );
    const closed = [...active].every((key) => {
      const idx = key.lastIndexOf(" > ");
      return idx < 0 || active.has(key.slice(0, idx));
    });
    if (closed) variants.push(active);
  }
  return variants;
}

function variantLabel(mode, active) {
  return active.size === 0 ? mode : `${mode} ${[...active].join(" + ")}`;
}

// 指定モード・指定条件 (成立させる条件経路キーの集合。空 = 条件なし) で適用される :root の
// 宣言を、ソース順に後勝ちで重ねる。配色以外の条件付き at-rule は、入れ子の経路が
// active に含まれるときだけ適用する。他セレクタの同名プロパティは混入させない (#123)。
function applyRoots(source, mode, active, decls, seen, chain = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    // セレクタリスト (:root, .unused) 内の :root も :root への適用として扱う (#231)。
    if (
      !prelude.startsWith("@") &&
      prelude.split(",").some((s) => s.trim() === ":root")
    ) {
      seen.root = true;
      for (const [k, v] of parseDeclarations(body)) applyDecl(decls, k, v);
    } else if (isConditional(prelude)) {
      const scheme = schemeAppliesTo(prelude, mode);
      if (scheme === false) continue;
      const next = scheme === null ? [...chain, prelude] : chain;
      if (scheme === null && !active.has(next.join(" > "))) continue;
      if (scheme === true)
        seen[mode === "dark" ? "darkRoot" : "lightRoot"] = true;
      applyRoots(body, mode, active, decls, seen, next);
    }
  }
}

// :root の宣言を CSS 全体から出現順に解決する (#127, #129, #151)。
// light / dark の各モードに、配色以外の @media 条件ごとの variant（条件なし + 各条件）を
// 掛け合わせて検査する。条件が満たされない場合と満たされる場合の両方を見るため、
// 幅条件内の上書きも、それが外れた状態の元の値も見逃さない。
function collectModes(source) {
  const variants = buildVariants(source);
  const modes = [];
  let hasLightRoot = false;
  let hasDarkRoot = false;
  for (const mode of ["light", "dark"]) {
    for (const active of variants) {
      const decls = new Map();
      const seen = {};
      applyRoots(source, mode, active, decls, seen);
      if (active.size === 0) {
        if (seen.root) hasLightRoot = true;
        if (mode === "dark" && seen.darkRoot) hasDarkRoot = true;
      }
      modes.push({
        name: variantLabel(mode, active),
        mode,
        decls,
      });
    }
  }
  if (!hasLightRoot) {
    throw new Error("ライトモードの :root ブロックが見つかりません");
  }
  if (!hasDarkRoot) {
    throw new Error("ダークモードの :root ブロックが見つかりません");
  }
  return modes;
}

const css = stripComments(readFileSync(CSS_PATH, "utf8"));
const modes = collectModes(css);

let hasFailure = false;
for (const { name, decls } of modes) {
  for (const token of TOKENS) {
    if (!decls.has(token)) {
      throw new Error(`${name} モードに ${token} がありません`);
    }
    const hex = resolve(decls, decls.get(token).value);
    const ratio = contrastWithWhite(hex);
    const ok = ratio >= MIN_CONTRAST;
    if (!ok) hasFailure = true;
    console.log(
      `${ok ? "OK " : "NG "} ${name} ${token} #${hex} white contrast ${ratio.toFixed(3)}`
    );
  }
}

// 宣言を適用する。!important は通常宣言より優先し、同じ重要度ならソース順で後勝ち (#149)。
function applyDecl(props, name, decl) {
  const prev = props.get(name);
  if (prev?.important && !decl.important) return;
  props.set(name, decl);
}

// 色名・関数名・16進は大文字小文字を区別しないので小文字化するが、カスタムプロパティ名
// (--Foo) は大文字小文字を区別するため保持する。小文字化すると別変数と誤認する (#241)。
function lowerKeepCustomProps(value) {
  return value
    .split(/(--[\w-]+)/)
    .map((part, i) => (i % 2 === 1 ? part : part.toLowerCase()))
    .join("");
}

// 通常プロパティ (color / background など) の宣言を { value, important, order } で返す。
function parseProps(body) {
  const props = new Map();
  let order = 0;
  for (const decl of body.split(";")) {
    const idx = decl.indexOf(":");
    if (idx < 0) continue;
    const name = decl.slice(0, idx).trim().toLowerCase();
    if (!name || name.startsWith("--")) continue;
    const raw = decl.slice(idx + 1);
    applyDecl(props, name, {
      value: lowerKeepCustomProps(raw.replace(/\s*!important\s*$/i, "").trim()),
      important: /!important\s*$/i.test(raw),
      order: order++,
    });
  }
  return props;
}

// セレクタに一致するルールの宣言を、指定モード・指定条件 (条件の連なり。空 = 条件なし)
// で適用される at-rule 内も含めてソース順に集める。配色以外の条件は、入れ子の経路が
// active (成立させる条件経路キーの集合) に含まれるときだけ適用し、成立させない条件内の
// 上書きを混同しない (#162, #259)。
function collectRules(source, selector, mode, active, chain = []) {
  const rules = [];
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      const scheme = schemeAppliesTo(prelude, mode);
      if (scheme === false) continue;
      const next = scheme === null ? [...chain, prelude] : chain;
      if (scheme === null && !active.has(next.join(" > "))) continue;
      rules.push(...collectRules(body, selector, mode, active, next));
    } else if (prelude.split(",").some((s) => s.trim() === selector)) {
      const props = parseProps(body);
      props.custom = parseDeclarations(body);
      rules.push(props);
    }
  }
  return rules;
}

// names 間 (background / background-color など) も、ルール内の宣言順を保って重ねる (#161)。
function lastValue(rules, names) {
  const merged = new Map();
  for (const props of rules) {
    const decls = names.filter((n) => props.has(n)).map((n) => props.get(n));
    decls.sort((a, b) => a.order - b.order);
    for (const decl of decls) applyDecl(merged, "value", decl);
  }
  return merged.get("value")?.value;
}

// 各セレクタの実効背景が検査対象トークンを参照し、実効文字色が白であることを
// 後続ルールによる上書きも含めて検証する (#140)。
const WHITE_TEXT_TARGETS = [
  { selector: ".cta-primary", bg: "--color-cta-bg" },
  {
    selector: ".cta-primary:hover",
    bg: "--color-cta-bg-hover",
    base: ".cta-primary",
  },
  { selector: ".skip-link", bg: "--color-cta-bg" },
  // フォーカス状態もベース宣言に重ねて解決し、白背景などへの上書きを検知する (#181)。
  {
    selector: ".cta-primary:focus-visible",
    bg: "--color-cta-bg",
    base: ".cta-primary",
  },
  {
    selector: ".skip-link:focus",
    bg: "--color-cta-bg",
    base: ".skip-link",
  },
];

const variants = buildVariants(css);
for (const mode of ["light", "dark"]) {
  for (const active of variants) {
    const label = variantLabel(mode, active);
    for (const { selector, bg, base } of WHITE_TEXT_TARGETS) {
      const own = collectRules(css, selector, mode, active);
      if (active.size === 0 && own.length === 0) {
        throw new Error(`${selector} のルールが見つかりません`);
      }
      const rules = [
        ...(base ? collectRules(css, base, mode, active) : []),
        ...own,
      ];
      const bgValue = lastValue(rules, ["background", "background-color"]);
      const bgOk = bgValue === `var(${bg})`;
      const color = lastValue(rules, ["color"]);
      const colorOk = color !== undefined && WHITE_VALUES.has(color);
      // :root で検査したトークン値が要素上の上書きで変わらないことを保証する (#169)。
      const overridden = TOKENS.filter((t) =>
        rules.some((props) => props.custom.has(t))
      );
      const overrideOk = overridden.length === 0;
      // background-image / all は配色を解析できない形で変えうるため、指定自体を拒否する (#199)。
      const image = lastValue(rules, ["background-image"]);
      const imageOk = image === undefined || image === "none";
      const allValue = lastValue(rules, ["all"]);
      const allOk = allValue === undefined;
      // -webkit-text-fill-color は color を無視して文字の塗り色を変えるため、指定自体を拒否する (#208)。
      const fill = lastValue(rules, ["-webkit-text-fill-color"]);
      const fillOk = fill === undefined;
      if (!bgOk || !colorOk || !overrideOk || !imageOk || !allOk || !fillOk) {
        hasFailure = true;
      }
      if (!fillOk) {
        console.log(
          `NG  ${label} ${selector} -webkit-text-fill-color ${fill} (解析できない配色変更)`
        );
      }
      if (!imageOk) {
        console.log(
          `NG  ${label} ${selector} background-image ${image} (解析できない配色変更)`
        );
      }
      if (!allOk) {
        console.log(
          `NG  ${label} ${selector} all ${allValue} (解析できない配色変更)`
        );
      }
      if (!overrideOk) {
        console.log(
          `NG  ${label} ${selector} ${overridden.join(", ")} を要素上で上書きしています (:root の検査値と食い違う)`
        );
      }
      console.log(
        `${bgOk ? "OK " : "NG "} ${label} ${selector} background ${bgValue ?? "(未指定)"} (期待: var(${bg}))`
      );
      console.log(
        `${colorOk ? "OK " : "NG "} ${label} ${selector} color ${color ?? "(未指定)"} (白文字前提)`
      );
    }
  }
}

// body / html / main など祖先になりうる要素型セレクタ (と *) 上の背景トークン上書きは、
// :root の検査値と食い違ったまま CTA に継承されるため拒否する (#171)。クラス等の
// 祖先は HTML を見ないと判定できないので対象外 (要素自身は上記 #169 で検査済み)。
const TYPE_SELECTOR = /^(\*|[a-z][a-z0-9-]*)$/i;
// ルート要素への複合セレクタ (html:root, :root:not(.x), html[lang] など)。単独の :root は
// 検査値そのものなので除き、結合子を含まないものだけを対象にする (#237)。
const ROOT_COMPOUND =
  /^(?:html|:root)(?:[:.#[][^\s>+~]*)?$|^html(?![\w-])[^\s>+~]*$/i;

// :not(.a .b) のように括弧・角括弧内に空白や結合子を含む場合も複合セレクタとして
// 扱えるよう、内側を潰してから判定する。
function collapseGroups(s) {
  let prev;
  let cur = s;
  do {
    prev = cur;
    cur = cur.replace(/\([^()]*\)|\[[^[\]]*\]/g, "()");
  } while (cur !== prev);
  return cur;
}

function isAncestorSelector(s) {
  if (TYPE_SELECTOR.test(s)) return true;
  if (s.toLowerCase() === ":root") return false;
  return ROOT_COMPOUND.test(collapseGroups(s));
}

// 背景トークンが var() で辿る参照先のカスタムプロパティ名も、トークン自身と同様に
// 祖先経由の上書きから守る必要がある (#245)。全モード・全条件の宣言から集める。
// 兄弟の @media / @supports が同時成立したときだけ繋がる参照も拾えるよう、全 variant の
// 参照の辺を合算したグラフで、トークンから到達できる名前の閉包を取る。
function collectWatchedProps(allModes) {
  const edges = new Map();
  for (const { decls } of allModes) {
    for (const [name, { value }] of decls) {
      if (!value.startsWith("var(")) continue;
      if (!edges.has(name)) edges.set(name, new Set());
      edges.get(name).add(value.slice(4, -1).trim());
    }
  }
  const watched = new Set(TOKENS);
  const queue = [...TOKENS];
  while (queue.length > 0) {
    for (const next of edges.get(queue.pop()) ?? []) {
      if (!watched.has(next)) {
        watched.add(next);
        queue.push(next);
      }
    }
  }
  return watched;
}

function findAncestorOverrides(source, watched, found = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      findAncestorOverrides(body, watched, found);
      continue;
    }
    const selectors = prelude.split(",").map((s) => s.trim());
    if (!selectors.some(isAncestorSelector)) continue;
    const decls = parseDeclarations(body);
    for (const token of watched) {
      if (decls.has(token)) found.push({ selector: prelude, token });
    }
  }
  return found;
}

for (const { selector, token } of findAncestorOverrides(
  css,
  collectWatchedProps(modes)
)) {
  hasFailure = true;
  console.log(
    `NG  ${selector} が ${token} を上書きしています (祖先経由で継承され :root の検査値と食い違う)`
  );
}

// 未対応 at-rule の検知は、content: "@layer" のような文字列リテラル内の語を
// 誤検知しないよう、文字列を除いたコピーに対して行う (#247)。
// 文字列外のエスケープ (セレクタ中の `\"` など) は先に消費して引用符の開始と誤認せず、
// 文字列内のバックスラッシュ + CRLF は 1 つの行継続として扱う。
const cssWithoutStrings = css.replace(
  /\\(?:\r\n|[\s\S])|"(?:[^"\\\r\n]|\\(?:\r\n|[\s\S]))*"|'(?:[^'\\\r\n]|\\(?:\r\n|[\s\S]))*'/g,
  (token) => (token.startsWith("\\") ? token : '""')
);

// @layer はレイヤー順によるカスケードを解析しておらず、内側の宣言を黙って無視して
// しまうため、未対応構文として明示的に失敗させる (#175)。
if (/@layer\b/i.test(cssWithoutStrings)) {
  throw new Error(
    "@layer は未対応です (レイヤー内の上書きを検査できないため拒否します)"
  );
}

// @container も同様に、コンテナ条件内の配色変更を解析できず黙って無視してしまうため、
// 未対応構文として明示的に失敗させる (#182)。
if (/@container\b/i.test(cssWithoutStrings)) {
  throw new Error(
    "@container は未対応です (コンテナ条件内の上書きを検査できないため拒否します)"
  );
}

// @scope もスコープ解決を行わず内側の配色変更を黙って無視してしまうため、
// 未対応構文として明示的に失敗させる (#188)。
if (/@scope\b/i.test(cssWithoutStrings)) {
  throw new Error(
    "@scope は未対応です (スコープ内の上書きを検査できないため拒否します)"
  );
}

// CSS ネスト (`.cta-primary { & { ... } }` など) は parseBlocks が外側のブロックしか
// 返さず、内側の配色宣言を解析できず黙って無視してしまうため、通常ルール内に
// 波括弧が入れ子になっていたら未対応構文として明示的に失敗させる (#185)。
function findNestedStyleRules(source, found = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      findNestedStyleRules(body, found);
    } else if (!prelude.startsWith("@") && body.includes("{")) {
      found.push(prelude);
    }
  }
  return found;
}

const nested = findNestedStyleRules(css);
if (nested.length > 0) {
  throw new Error(
    `CSS ネストは未対応です (ネスト内の配色変更を検査できないため拒否します): ${nested.join(", ")}`
  );
}

// collectRules はセレクタ文字列の完全一致で宣言を集めるため、`.card .cta-primary` の
// ような子孫・複合セレクタによる配色上書きを検査できない。対象クラスを含む未対応の
// セレクタが配色を指定していたら、黙って見逃さず明示的に失敗させる (#179)。
const TARGET_CLASSES = [".cta-primary", ".skip-link"];
const KNOWN_SELECTORS = new Set([
  ...WHITE_TEXT_TARGETS.map((t) => t.selector),
  ".cta-primary:focus-visible",
  ".skip-link:focus",
]);
const COLOR_PROPS = [
  "color",
  "background",
  "background-color",
  "background-image",
  "all",
  "-webkit-text-fill-color",
];

function findUnsupportedTargetRules(source, found = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      findUnsupportedTargetRules(body, found);
      continue;
    }
    const props = parseProps(body);
    const setsColor =
      COLOR_PROPS.some((n) => props.has(n)) ||
      TOKENS.some((t) => parseDeclarations(body).has(t));
    if (!setsColor) continue;
    for (const part of prelude.split(",").map((s) => s.trim())) {
      const mentionsTarget = TARGET_CLASSES.some((c) =>
        new RegExp(`${c.replace(".", "\\.")}(?![\\w-])`).test(part)
      );
      if (mentionsTarget && !KNOWN_SELECTORS.has(part)) found.push(part);
    }
  }
  return found;
}

const unsupported = findUnsupportedTargetRules(css);
if (unsupported.length > 0) {
  throw new Error(
    `未対応のセレクタが CTA / skip-link の配色を指定しています (子孫・複合セレクタは検査できないため拒否します): ${unsupported.join(", ")}`
  );
}

// `a { color: #fff !important; background: #fff !important }` のような要素・全称セレクタの
// 重要宣言は、対象クラスを含まないため上記では拾えず、CTA / skip-link の配色を詳細度に
// 関係なく上書きする。詳細度の解決はせず、既知セレクタ以外の配色の重要宣言は
// 解析できない上書きとして明示的に拒否する (#191)。
function findImportantColorOverrides(source, found = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      findImportantColorOverrides(body, found);
      continue;
    }
    if (prelude.startsWith("@")) continue;
    const props = parseProps(body);
    if (COLOR_PROPS.some((n) => props.get(n)?.important)) found.push(prelude);
  }
  return found;
}

const importantOverrides = findImportantColorOverrides(css).filter(
  (prelude) =>
    !prelude
      .split(",")
      .map((s) => s.trim())
      .every((s) => KNOWN_SELECTORS.has(s))
);
if (importantOverrides.length > 0) {
  throw new Error(
    `既知のセレクタ以外が配色を !important で指定しています (CTA / skip-link への上書きを検査できないため拒否します): ${importantOverrides.join(", ")}`
  );
}

// @keyframes 内の配色変更は解析しないため、CTA / skip-link (と、それに当たりうる
// 要素型・全称セレクタ) への animation / animation-name 指定は、背景色の上書きを
// 見逃す経路になる。none 以外の指定は明示的に拒否する (#205)。麺・湯気など他要素の
// アニメーションは対象外。
function findAnimatedTargets(source, found = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      findAnimatedTargets(body, found);
      continue;
    }
    if (prelude.startsWith("@")) continue;
    const props = parseProps(body);
    const animated = ["animation", "animation-name"].some(
      (n) => props.has(n) && props.get(n).value !== "none"
    );
    if (!animated) continue;
    for (const part of prelude.split(",").map((s) => s.trim())) {
      const mentionsTarget = TARGET_CLASSES.some((c) =>
        new RegExp(`${c.replace(".", "\\.")}(?![\\w-])`).test(part)
      );
      if (mentionsTarget || TYPE_SELECTOR.test(part)) found.push(part);
    }
  }
  return found;
}

const animatedTargets = findAnimatedTargets(css);
if (animatedTargets.length > 0) {
  throw new Error(
    `CTA / skip-link に当たりうるセレクタが animation を指定しています (キーフレーム内の配色変更を検査できないため拒否します): ${animatedTargets.join(", ")}`
  );
}

// filter / backdrop-filter は描画後の色を変える (brightness(0) で黒潰しなど) が、
// 配色プロパティとしては解析しないため、CTA / skip-link (と、それに当たりうる要素型・
// 全称セレクタ) への none 以外の指定を明示的に拒否する (#212)。
function findFilteredTargets(source, found = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      findFilteredTargets(body, found);
      continue;
    }
    if (prelude.startsWith("@")) continue;
    const props = parseProps(body);
    const filtered = ["filter", "backdrop-filter"].some(
      (n) => props.has(n) && props.get(n).value !== "none"
    );
    if (!filtered) continue;
    for (const part of prelude.split(",").map((s) => s.trim())) {
      const mentionsTarget = TARGET_CLASSES.some((c) =>
        new RegExp(`${c.replace(".", "\\.")}(?![\\w-])`).test(part)
      );
      if (mentionsTarget || TYPE_SELECTOR.test(part)) found.push(part);
    }
  }
  return found;
}

const filteredTargets = findFilteredTargets(css);
if (filteredTargets.length > 0) {
  throw new Error(
    `CTA / skip-link に当たりうるセレクタが filter を指定しています (描画後の配色変更を検査できないため拒否します): ${filteredTargets.join(", ")}`
  );
}

// opacity は要素ごと透過・不可視にして配色検査を無効化できる (opacity: 0 など) が、
// 配色プロパティとしては解析しないため、CTA / skip-link (と、それに当たりうる要素型・
// 全称セレクタ) への 1 / 100% 以外の指定を明示的に拒否する (#227)。
const OPAQUE_VALUES = new Set(["1", "1.0", "100%"]);

function findTransparentTargets(source, found = []) {
  for (const { prelude, body } of parseBlocks(source)) {
    if (isConditional(prelude)) {
      findTransparentTargets(body, found);
      continue;
    }
    if (prelude.startsWith("@")) continue;
    const props = parseProps(body);
    if (
      !props.has("opacity") ||
      OPAQUE_VALUES.has(props.get("opacity").value)
    ) {
      continue;
    }
    for (const part of prelude.split(",").map((s) => s.trim())) {
      const mentionsTarget = TARGET_CLASSES.some((c) =>
        new RegExp(`${c.replace(".", "\\.")}(?![\\w-])`).test(part)
      );
      if (mentionsTarget || TYPE_SELECTOR.test(part)) found.push(part);
    }
  }
  return found;
}

const transparentTargets = findTransparentTargets(css);
if (transparentTargets.length > 0) {
  throw new Error(
    `CTA / skip-link に当たりうるセレクタが opacity を指定しています (透過込みの配色を検査できないため拒否します): ${transparentTargets.join(", ")}`
  );
}

// フォールバックなしの var() は、参照先が条件なしの :root に無いと、どの条件も成立しない
// 環境でプロパティが無効化される (ダーク側だけに定義した湯気の色が消えた #433)。
function findUndefinedVarRefs(source) {
  const defined = new Set();
  for (const { prelude, body } of parseBlocks(source)) {
    if (!prelude.split(",").some((s) => s.trim() === ":root")) continue;
    for (const name of parseDeclarations(body).keys()) defined.add(name);
  }
  const refs = source.matchAll(/var\(\s*(--[\w-]+)\s*\)/gi);
  return [...new Set([...refs].map((m) => m[1]))].filter(
    (name) => !defined.has(name)
  );
}

const undefinedRefs = findUndefinedVarRefs(cssWithoutStrings);
if (undefinedRefs.length > 0) {
  throw new Error(
    `条件なしの :root に定義の無いカスタムプロパティを参照しています: ${undefinedRefs.join(", ")}`
  );
}

if (hasFailure) {
  console.error(
    `\n白文字との対比が ${MIN_CONTRAST}:1 未満のトークン、または白文字前提に反する文字色があります。`
  );
  process.exit(1);
}
