#!/usr/bin/env node
// check-contrast.mjs の CSS コメント解析に関する回帰検査 (#99)。
// parseDeclarations() がコメント内のカスタムプロパティも宣言として拾ってしまい、
// 閾値未達の見逃し・正常な配色の誤検知を引き起こしていた不具合を再発させない。

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const CSS_SOURCE = readFileSync(
  join(REPO_ROOT, "src/styles/global.css"),
  "utf8"
);
const SCRIPT_SOURCE = readFileSync(
  join(REPO_ROOT, "scripts/check-contrast.mjs"),
  "utf8"
);

const OLD_HOVER_DECL = "  --color-cta-bg-hover: #b8511f;";

assert.ok(
  CSS_SOURCE.includes(OLD_HOVER_DECL),
  "global.css の --color-cta-bg-hover 宣言が想定と異なります"
);

const LIGHT_CTA_DECL = "  --color-cta-bg: var(--color-accent);";
const DARK_MEDIA = "@media (prefers-color-scheme: dark) {";

assert.ok(
  CSS_SOURCE.includes(LIGHT_CTA_DECL) && CSS_SOURCE.includes(DARK_MEDIA),
  "global.css のライト側 --color-cta-bg 宣言またはダーク @media が想定と異なります"
);

const DARK_HOVER_DECL = "    --color-cta-bg-hover: #b8511f;\n";

assert.ok(
  CSS_SOURCE.includes(DARK_HOVER_DECL),
  "global.css のダーク側 --color-cta-bg-hover 宣言が想定と異なります"
);

const CASES = [
  { name: "baseline", css: CSS_SOURCE, expectedExitCode: 0 },
  {
    name: "cta_primary_black_important_unlayered",
    css: `${CSS_SOURCE}\n.cta-primary {\n  color: black !important;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "白文字前提",
  },
  {
    name: "cta_primary_black_important_in_layer",
    css: `${CSS_SOURCE}\n@layer regression {\n  .cta-primary {\n    color: black !important;\n  }\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "@layer は未対応",
  },
  {
    name: "cta_primary_white_background_in_container",
    css: `${CSS_SOURCE}\n.card {\n  container-type: inline-size;\n}\n@container (min-width: 1px) {\n  .cta-primary {\n    background: #ffffff;\n    color: #fff;\n  }\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "@container は未対応",
  },
  {
    name: "cta_primary_white_background_in_scope",
    css: `${CSS_SOURCE}\n@scope (.card) {\n  .cta-primary {\n    background: #ffffff;\n    color: #fff;\n  }\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "@scope は未対応",
  },
  {
    name: "cta_primary_descendant_selector_white_background",
    css: `${CSS_SOURCE}\n.card .cta-primary {\n  color: #ffffff;\n  background: #ffffff;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "未対応のセレクタ",
  },
  {
    name: "cta_primary_nested_white_background",
    css: `${CSS_SOURCE}\n.cta-primary {\n  & {\n    background: #ffffff;\n    color: #fff;\n  }\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "CSS ネストは未対応",
  },
  {
    name: "safe_unrelated_rule_after_baseline",
    css: `${CSS_SOURCE}\n.unrelated {\n  color: #333;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "white_hover",
    css: CSS_SOURCE.replace(OLD_HOVER_DECL, "  --color-cta-bg-hover: #ffffff;"),
    expectedExitCode: 1,
  },
  {
    name: "white_hover_with_old_value_comment",
    css: CSS_SOURCE.replace(
      OLD_HOVER_DECL,
      "  --color-cta-bg-hover: #ffffff;\n" +
        "  /* Previous value: --color-cta-bg-hover: #b8511f; */"
    ),
    expectedExitCode: 1,
  },
  {
    name: "safe_hover_with_white_comment",
    css: CSS_SOURCE.replace(
      OLD_HOVER_DECL,
      `${OLD_HOVER_DECL}\n  /* Example: --color-cta-bg-hover: #ffffff; */`
    ),
    expectedExitCode: 0,
  },
  {
    name: "self_referencing_var",
    css: CSS_SOURCE.replace(
      "--color-cta-bg: var(--color-accent);",
      "--color-cta-bg: var(--color-cta-bg);"
    ),
    expectedExitCode: 1,
    expectedStderr: "循環参照",
  },
  {
    name: "mutually_referencing_vars",
    css: CSS_SOURCE.replace(
      "--color-accent: #8b3d1a;",
      "--color-accent: var(--color-cta-bg);"
    ),
    expectedExitCode: 1,
    expectedStderr: "循環参照",
  },
  {
    name: "white_root_masked_by_unrelated_selector",
    css: CSS_SOURCE.replace(
      LIGHT_CTA_DECL,
      "  --color-cta-bg: #ffffff;"
    ).replace(
      DARK_MEDIA,
      `.unused {\n  --color-cta-bg: #8b3d1a;\n}\n\n${DARK_MEDIA}`
    ),
    expectedExitCode: 1,
  },
  {
    name: "safe_root_with_unrelated_white_selector",
    css: CSS_SOURCE.replace(
      DARK_MEDIA,
      `.unused {\n  --color-cta-bg: #ffffff;\n}\n\n${DARK_MEDIA}`
    ),
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_black_text",
    css: CSS_SOURCE.replace(
      ".cta-primary {\n  display: inline-block;\n  background: var(--color-cta-bg);\n  color: #fff;",
      ".cta-primary {\n  display: inline-block;\n  background: var(--color-cta-bg);\n  color: #000;"
    ),
    expectedExitCode: 1,
    expectedStderr: "白文字前提",
  },
  {
    name: "skip_link_black_text",
    css: CSS_SOURCE.replace(
      "  background: var(--color-cta-bg);\n  color: #fff;\n  padding: var(--space-two) var(--space-three);",
      "  background: var(--color-cta-bg);\n  color: #000;\n  padding: var(--space-two) var(--space-three);"
    ),
    expectedExitCode: 1,
    expectedStderr: "白文字前提",
  },
  {
    name: "cta_primary_text_color_removed",
    css: CSS_SOURCE.replace(
      "  background: var(--color-cta-bg);\n  color: #fff;\n  text-decoration: none;",
      "  background: var(--color-cta-bg);\n  text-decoration: none;"
    ),
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_long_white_hex",
    css: CSS_SOURCE.replace(
      ".cta-primary {\n  display: inline-block;\n  background: var(--color-cta-bg);\n  color: #fff;",
      ".cta-primary {\n  display: inline-block;\n  background: var(--color-cta-bg);\n  color: #FFFFFF;"
    ),
    expectedExitCode: 0,
  },
  {
    name: "trailing_light_root_white",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "trailing_light_root_safe",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: #7a3416;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "root_important_white_masked_by_later_normal_root",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: #ffffff !important;\n}\n:root {\n  --color-cta-bg: #8b3d1a;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "root_important_safe_over_later_white_normal_root",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: #8b3d1a !important;\n}\n:root {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "root_same_block_important_white_masked_by_normal",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: #ffffff !important;\n  --color-cta-bg: #8b3d1a;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "root_white_without_trailing_semicolon",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: #ffffff\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "cta_primary_white_token_without_trailing_semicolon",
    css: `${CSS_SOURCE}\n.cta-primary {\n  --color-cta-bg: #ffffff\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "body_white_token_without_trailing_semicolon",
    css: `${CSS_SOURCE}\nbody {\n  --color-cta-bg: #ffffff\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "root_safe_without_trailing_semicolon",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: #7a3416\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_local_token_override",
    css: `${CSS_SOURCE}\n.cta-primary {\n  --color-cta-bg: #ffffff;\n  --color-cta-bg-hover: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_hover_local_token_override",
    css: `${CSS_SOURCE}\n.cta-primary:hover {\n  --color-cta-bg-hover: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "skip_link_local_token_override",
    css: `${CSS_SOURCE}\n.skip-link {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_local_token_override_in_media",
    css: `${CSS_SOURCE}\n${DARK_MEDIA}\n  .cta-primary {\n    --color-cta-bg: #ffffff;\n  }\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "body_token_override_white",
    css: `${CSS_SOURCE}\nbody {\n  --color-cta-bg: #ffffff;\n  --color-cta-bg-hover: #ffffff;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "body_token_override_in_media",
    css: `${CSS_SOURCE}\n${DARK_MEDIA}\n  body {\n    --color-cta-bg: #7a3416;\n  }\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "body_unrelated_custom_property",
    css: `${CSS_SOURCE}\nbody {\n  --page-gap: 8px;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_unrelated_local_property",
    css: `${CSS_SOURCE}\n.cta-primary {\n  --cta-shadow: 0 0 0 #000;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "trailing_dark_media_root_white",
    css:
      `${CSS_SOURCE}\n${DARK_MEDIA}\n  :root {\n` +
      "    --color-cta-bg: #ffffff;\n    --color-cta-bg-hover: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
  },
  {
    name: "trailing_dark_media_root_safe",
    css:
      `${CSS_SOURCE}\n${DARK_MEDIA}\n  :root {\n` +
      "    --color-cta-bg: #7a3416;\n  }\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_trailing_white_background",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background: #ffffff;\n  color: #fff;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "白文字前提",
  },
  {
    name: "cta_primary_direct_white_background",
    css: CSS_SOURCE.replace(
      ".cta-primary {\n  display: inline-block;\n  background: var(--color-cta-bg);",
      ".cta-primary {\n  display: inline-block;\n  background: #ffffff;"
    ),
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_trailing_background_color_override",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background-color: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_hover_direct_white_background",
    css: CSS_SOURCE.replace(
      "  background: var(--color-cta-bg-hover);",
      "  background: #ffffff;"
    ),
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_hover_black_text",
    css: `${CSS_SOURCE}\n.cta-primary:hover {\n  color: #000;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_dark_media_white_background",
    css: `${CSS_SOURCE}\n${DARK_MEDIA}\n  .cta-primary {\n    background: #ffffff;\n  }\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_light_black_text_masked_by_dark_white_text",
    css:
      `${CSS_SOURCE}\n.cta-primary {\n  color: #000;\n}\n` +
      `${DARK_MEDIA}\n  .cta-primary {\n    color: #fff;\n  }\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "白文字前提",
  },
  {
    name: "cta_primary_dark_black_text_masked_by_light_white_text",
    css: `${CSS_SOURCE}\n${DARK_MEDIA}\n  .cta-primary {\n    color: #000;\n  }\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_light_white_background_masked_by_dark_token",
    css:
      `${CSS_SOURCE}\n.cta-primary {\n  background: #ffffff;\n}\n` +
      `${DARK_MEDIA}\n  .cta-primary {\n    background: var(--color-cta-bg);\n  }\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_dark_only_white_text_override_safe",
    css: `${CSS_SOURCE}\n${DARK_MEDIA}\n  .cta-primary {\n    color: #ffffff;\n  }\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_black_text_masked_by_exclusive_width_media",
    css:
      `${CSS_SOURCE}\n@media (max-width: 600px) {\n  .cta-primary {\n    color: #000;\n  }\n}\n` +
      "@media (min-width: 900px) {\n  .cta-primary {\n    color: #fff;\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字前提",
  },
  {
    name: "cta_bg_white_by_simultaneous_sibling_media",
    css:
      `${CSS_SOURCE}\n:root {\n  --combined-bg: #8b3d1a;\n}\n` +
      "@media (min-width: 600px) {\n  :root {\n    --color-cta-bg: var(--combined-bg);\n  }\n}\n" +
      "@media (prefers-contrast: more) {\n  :root {\n    --combined-bg: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "cta_bg_dark_by_simultaneous_sibling_media_safe",
    css:
      `${CSS_SOURCE}\n:root {\n  --combined-bg: #8b3d1a;\n}\n` +
      "@media (min-width: 600px) {\n  :root {\n    --color-cta-bg: var(--combined-bg);\n  }\n}\n" +
      "@media (prefers-contrast: more) {\n  :root {\n    --combined-bg: #5a2a10;\n  }\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "too_many_sibling_conditions_rejected",
    css:
      CSS_SOURCE +
      Array.from(
        { length: 11 },
        (_, i) =>
          `\n@media (min-width: ${1000 + i}px) {\n  .x { margin: 0; }\n}\n`
      ).join(""),
    expectedExitCode: 1,
    expectedStderr: "同時成立の組み合わせを検査できません",
  },
  {
    name: "cta_primary_white_text_in_width_media_safe",
    css: `${CSS_SOURCE}\n@media (max-width: 600px) {\n  .cta-primary {\n    color: #ffffff;\n  }\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "skip_link_trailing_white_background",
    css: `${CSS_SOURCE}\n.skip-link {\n  background: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_trailing_same_token_background",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background: var(--color-cta-bg);\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_important_white_background_masked_by_later_normal",
    css:
      `${CSS_SOURCE}\n.cta-primary {\n  background: #ffffff !important;\n}\n` +
      ".cta-primary {\n  background: var(--color-cta-bg);\n}\n",
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_important_black_text_masked_by_later_normal",
    css:
      `${CSS_SOURCE}\n.cta-primary {\n  color: #000 !important;\n}\n` +
      ".cta-primary {\n  color: #fff;\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字前提",
  },
  {
    name: "skip_link_important_safe_background_over_later_white_normal",
    css:
      `${CSS_SOURCE}\n.skip-link {\n  background: var(--color-cta-bg) !important;\n}\n` +
      ".skip-link {\n  background: #ffffff;\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "anchor_element_important_white_text_and_background",
    css: `${CSS_SOURCE}\na {\n  color: #ffffff !important;\n  background: #ffffff !important;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "!important",
  },
  {
    name: "universal_selector_important_background",
    css: `${CSS_SOURCE}\n* {\n  background-color: #ffffff !important;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "!important",
  },
  {
    name: "anchor_element_important_unrelated_declaration",
    css: `${CSS_SOURCE}\na {\n  text-decoration: none !important;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_same_block_important_white_masked_by_normal",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background: #ffffff !important;\n  background: var(--color-cta-bg);\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_same_block_shorthand_white_after_longhand",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background-color: var(--color-cta-bg);\n  background: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_same_block_longhand_safe_after_shorthand_white",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background: #ffffff;\n  background-color: var(--color-cta-bg);\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "width_media_root_white",
    css:
      `${CSS_SOURCE}\n@media (max-width: 600px) {\n  :root {\n` +
      "    --color-cta-bg: #ffffff;\n    --color-cta-bg-hover: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
  },
  {
    name: "supports_root_white",
    css:
      `${CSS_SOURCE}\n@supports (display: grid) {\n  :root {\n` +
      "    --color-cta-bg: #ffffff;\n    --color-cta-bg-hover: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "nested_media_supports_root_white",
    css:
      `${CSS_SOURCE}\n@media (max-width: 600px) {\n  @supports (display: grid) {\n    :root {\n` +
      "      --color-cta-bg: #ffffff;\n    }\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "nested_media_supports_root_safe",
    css:
      `${CSS_SOURCE}\n@media (max-width: 600px) {\n  @supports (display: grid) {\n    :root {\n` +
      "      --color-cta-bg: #7a3416;\n    }\n  }\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "uppercase_media_root_white",
    css:
      `${CSS_SOURCE}\n@MEDIA (min-width: 1px) {\n  :root {\n` +
      "    --color-cta-bg: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "uppercase_supports_root_white",
    css:
      `${CSS_SOURCE}\n@SUPPORTS (display: grid) {\n  :root {\n` +
      "    --color-cta-bg: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "mixed_case_nested_media_supports_root_white",
    css:
      `${CSS_SOURCE}\n@Media (max-width: 600px) {\n  @Supports (display: grid) {\n    :root {\n` +
      "      --color-cta-bg: #ffffff;\n    }\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "uppercase_light_scheme_media_root_white",
    css:
      `${CSS_SOURCE}\n@MEDIA (PREFERS-COLOR-SCHEME: LIGHT) {\n  :root {\n` +
      "    --color-cta-bg: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "uppercase_media_root_safe",
    css:
      `${CSS_SOURCE}\n@MEDIA (min-width: 1px) {\n  :root {\n` +
      "    --color-cta-bg: #7a3416;\n  }\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "supports_root_safe",
    css:
      `${CSS_SOURCE}\n@supports (display: grid) {\n  :root {\n` +
      "    --color-cta-bg: #7a3416;\n  }\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "light_media_root_white",
    css:
      `${CSS_SOURCE}\n@media (prefers-color-scheme: light) {\n  :root {\n` +
      "    --color-cta-bg: #ffffff;\n    --color-cta-bg-hover: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
  },
  {
    name: "width_media_root_safe",
    css:
      `${CSS_SOURCE}\n@media (max-width: 600px) {\n  :root {\n` +
      "    --color-cta-bg: #7a3416;\n  }\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "light_media_root_safe",
    css:
      `${CSS_SOURCE}\n@media (prefers-color-scheme: light) {\n  :root {\n` +
      "    --color-cta-bg: #7a3416;\n  }\n}\n",
    expectedExitCode: 0,
  },
  {
    name: "light_media_root_white_hover_only",
    css:
      `${CSS_SOURCE}\n@media (prefers-color-scheme: light) {\n  :root {\n` +
      "    --color-cta-bg-hover: #ffffff;\n  }\n}\n",
    expectedExitCode: 1,
    expectedStderr: "白文字との対比",
  },
  {
    name: "cta_primary_focus_visible_white_on_white",
    css: `${CSS_SOURCE}\n.cta-primary:focus-visible {\n  background: #ffffff;\n  color: #fff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "skip_link_focus_white_on_white",
    css: `${CSS_SOURCE}\n.skip-link:focus {\n  background: #ffffff;\n  color: #fff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_focus_visible_outline_only_safe",
    css: `${CSS_SOURCE}\n.cta-primary:focus-visible {\n  outline: 3px solid #000;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_background_image_white",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background-image: linear-gradient(#ffffff, #ffffff);\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_background_image_none_safe",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background-image: none;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_all_initial",
    css: `${CSS_SOURCE}\n.cta-primary {\n  all: initial;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_hover_background_image_white",
    css: `${CSS_SOURCE}\n.cta-primary:hover {\n  background-image: linear-gradient(#fff, #fff);\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "compound_selector_background_image",
    css: `${CSS_SOURCE}\n.card .cta-primary {\n  background-image: linear-gradient(#fff, #fff);\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_text_fill_color_same_as_bg",
    css: `${CSS_SOURCE}\n.cta-primary {\n  -webkit-text-fill-color: #8b3d1a;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_hover_text_fill_color",
    css: `${CSS_SOURCE}\n.cta-primary:hover {\n  -webkit-text-fill-color: #b8511f;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_focus_visible_text_fill_color",
    css: `${CSS_SOURCE}\n.cta-primary:focus-visible {\n  -webkit-text-fill-color: #8b3d1a;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "skip_link_text_fill_color",
    css: `${CSS_SOURCE}\n.skip-link {\n  -webkit-text-fill-color: #8b3d1a;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "compound_selector_text_fill_color",
    css: `${CSS_SOURCE}\n.card .cta-primary {\n  -webkit-text-fill-color: #8b3d1a;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "未対応のセレクタ",
  },
  {
    name: "element_important_text_fill_color",
    css: `${CSS_SOURCE}\na {\n  -webkit-text-fill-color: #8b3d1a !important;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "element_important_all",
    css: `${CSS_SOURCE}\na {\n  all: initial !important;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "cta_primary_animation_white_keyframes",
    css: `${CSS_SOURCE}\n@keyframes invisible-cta {\n  from { background-color: #ffffff; }\n  to { background-color: #ffffff; }\n}\n.cta-primary {\n  animation: invisible-cta 1s infinite;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "animation を指定",
  },
  {
    name: "skip_link_animation_name",
    css: `${CSS_SOURCE}\n.skip-link:focus {\n  animation-name: steam-sway;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "animation を指定",
  },
  {
    name: "element_selector_animation",
    css: `${CSS_SOURCE}\na {\n  animation: noodle-droop 1s;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "animation を指定",
  },
  {
    name: "cta_primary_animation_none_safe",
    css: `${CSS_SOURCE}\n.cta-primary {\n  animation: none;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_filter_brightness_zero",
    css: `${CSS_SOURCE}\n.cta-primary {\n  filter: brightness(0);\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "filter を指定",
  },
  {
    name: "skip_link_filter_grayscale",
    css: `${CSS_SOURCE}\n.skip-link:focus {\n  filter: grayscale(1);\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "filter を指定",
  },
  {
    name: "element_selector_filter",
    css: `${CSS_SOURCE}\nbody {\n  filter: brightness(0);\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "filter を指定",
  },
  {
    name: "cta_primary_filter_none_safe",
    css: `${CSS_SOURCE}\n.cta-primary {\n  filter: none;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "cta_primary_opacity_zero",
    css: `${CSS_SOURCE}\n.cta-primary {\n  opacity: 0;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "opacity を指定",
  },
  {
    name: "skip_link_opacity_translucent",
    css: `${CSS_SOURCE}\n.skip-link:focus {\n  opacity: 0.5;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "opacity を指定",
  },
  {
    name: "element_selector_opacity_zero",
    css: `${CSS_SOURCE}\nbody {\n  opacity: 0;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "opacity を指定",
  },
  {
    name: "cta_primary_opacity_one_safe",
    css: `${CSS_SOURCE}\n.cta-primary {\n  opacity: 1;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "unrelated_class_opacity_safe",
    css: `${CSS_SOURCE}\n.decoration {\n  opacity: 0.3;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "dark_omitted_token_resolves_from_common_root",
    css: CSS_SOURCE.replace(DARK_HOVER_DECL, ""),
    expectedExitCode: 0,
  },
  {
    name: "dark_omitted_token_inherits_unsafe_common_value",
    css: CSS_SOURCE.replace(DARK_HOVER_DECL, "").replace(
      OLD_HOVER_DECL,
      "  --color-cta-bg-hover: #ffffff;"
    ),
    expectedExitCode: 1,
  },
  {
    name: "root_selector_list_white_cta_override_unsafe",
    css: `${CSS_SOURCE}\n:root, .unused {\n  --color-cta-bg: #ffffff;\n  --color-cta-bg-hover: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "root_selector_list_safe_override",
    css: `${CSS_SOURCE}\n.unused, :root {\n  --color-cta-bg: #8b3d1a;\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "html_root_compound_white_cta_override_unsafe",
    css: `${CSS_SOURCE}\nhtml:root {\n  --color-cta-bg: #ffffff !important;\n  --color-cta-bg-hover: #ffffff !important;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "root_compound_pseudo_white_cta_override_unsafe",
    css: `${CSS_SOURCE}\n:root:not(.x) {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "root_compound_not_with_space_white_cta_override_unsafe",
    css: `${CSS_SOURCE}\n:root:not(.a .b) {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "html_root_attribute_with_space_white_cta_override_unsafe",
    css: `${CSS_SOURCE}\nhtml[data-x="a b"] {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "html_root_compound_unrelated_prop_safe",
    css: `${CSS_SOURCE}\nhtml:root {\n  scroll-behavior: smooth;\n}\n`,
    expectedExitCode: 0,
  },
  // 背景トークンの参照先変数 (--color-accent) の祖先経由上書きも拒否する (#245)。
  {
    name: "html_root_compound_white_referenced_var_override_unsafe",
    css: `${CSS_SOURCE}\nhtml:root {\n  --color-accent: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "body_white_referenced_var_override_unsafe",
    css: `${CSS_SOURCE}\nbody {\n  --color-accent: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "html_root_compound_unrelated_custom_prop_safe",
    css: `${CSS_SOURCE}\nhtml:root {\n  --unrelated: #ffffff;\n}\n`,
    expectedExitCode: 0,
  },
  // 兄弟の @media / @supports が同時成立したときだけ繋がる参照先の上書きも拒否する (#245)。
  {
    name: "html_root_override_of_var_chained_across_sibling_conditions_unsafe",
    css: `${CSS_SOURCE}\n:root {\n  --color-cta-bg: var(--color-accent);\n  --color-accent: #8b3d1a;\n  --contrast-chain: #8b3d1a;\n  --contrast-leaf: #8b3d1a;\n}\n@media (min-width: 1px) {\n  :root {\n    --color-accent: var(--contrast-chain);\n  }\n}\n@supports (display: grid) {\n  :root {\n    --contrast-chain: var(--contrast-leaf);\n  }\n}\nhtml:root {\n  --contrast-leaf: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  // カスタムプロパティ名は大文字小文字を区別するため、値の小文字化で別変数と誤認しない (#241)。
  {
    name: "uppercase_custom_prop_white_background_reference",
    css: `${CSS_SOURCE}\n:root {\n  --COLOR-CTA-BG: #ffffff;\n}\n.cta-primary {\n  background: var(--COLOR-CTA-BG);\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "uppercase_function_name_keeps_token_reference",
    css: `${CSS_SOURCE}\n.cta-primary {\n  background: VAR(--color-cta-bg);\n}\n`,
    expectedExitCode: 0,
  },
  // content 文字列中の @layer / @container / @scope は at-rule ではないため拒否しない (#247)。
  {
    name: "content_string_with_layer_is_safe",
    css: `${CSS_SOURCE}\n.unrelated::after {\n  content: "@layer";\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "content_string_with_container_is_safe",
    css: `${CSS_SOURCE}\n.unrelated::after {\n  content: '@container';\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "content_string_with_scope_is_safe",
    css: `${CSS_SOURCE}\n.unrelated::after {\n  content: "a \\" @scope";\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "content_string_with_crlf_line_continuation_is_safe",
    css: `${CSS_SOURCE}\n.unrelated::after {\n  content: "a\\\r\n@layer";\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "at_layer_after_escaped_quote_outside_string_still_rejected",
    css: `${CSS_SOURCE}\n.a\\" {\n  color: #000;\n}\n@layer regression {\n  .cta-primary {\n    color: black !important;\n  }\n}\n.b\\" {\n  color: #000;\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "@layer は未対応",
  },
  {
    name: "at_layer_after_content_string_still_rejected",
    css: `${CSS_SOURCE}\n.unrelated::after {\n  content: "x";\n}\n@layer regression {\n  .cta-primary {\n    color: black !important;\n  }\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "@layer は未対応",
  },
  // content 文字列中の波括弧はブロック境界ではないため、後続の配色違反を見逃さない (#250)。
  {
    name: "content_string_with_close_brace_is_safe",
    css: `${CSS_SOURCE}\n.example::before {\n  content: "}";\n}\n`,
    expectedExitCode: 0,
  },
  {
    name: "white_cta_bg_after_content_close_brace_still_rejected",
    css: `${CSS_SOURCE}\n.example::before {\n  content: "}";\n}\n:root {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "white_cta_bg_after_content_open_brace_still_rejected",
    css: `${CSS_SOURCE}\n.example::before {\n  content: '{';\n}\n:root {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "white_cta_bg_after_crlf_line_continuation_and_brace_still_rejected",
    css: `${CSS_SOURCE}\n.example::before {\n  content: "a\\\r\n{";\n}\n:root {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  {
    name: "white_cta_bg_after_escaped_quote_and_brace_still_rejected",
    css: `${CSS_SOURCE}\n.example::before {\n  content: "\\" }";\n}\n:root {\n  --color-cta-bg: #ffffff;\n}\n`,
    expectedExitCode: 1,
  },
  // var() の参照先が条件なしの :root に無いと、条件が成立しない環境で無効になる (#433)。
  {
    name: "var_defined_only_in_dark_root",
    css: `${CSS_SOURCE}\n${DARK_MEDIA}\n  :root {\n    --dark-only: #ffffff;\n  }\n}\n.unrelated {\n  stroke: var(--dark-only);\n}\n`,
    expectedExitCode: 1,
    expectedStderr: "--dark-only",
  },
  {
    name: "undefined_var_with_fallback_is_safe",
    css: `${CSS_SOURCE}\n.unrelated {\n  stroke: var(--not-defined, #333333);\n}\n`,
    expectedExitCode: 0,
  },
];

function runCheckContrast(cssContent) {
  const dir = mkdtempSync(join(tmpdir(), "ramen-support-contrast-"));
  try {
    mkdirSync(join(dir, "scripts"));
    mkdirSync(join(dir, "src/styles"), { recursive: true });
    writeFileSync(join(dir, "scripts/check-contrast.mjs"), SCRIPT_SOURCE);
    writeFileSync(join(dir, "src/styles/global.css"), cssContent);
    return spawnSync(
      process.execPath,
      [join(dir, "scripts/check-contrast.mjs")],
      { encoding: "utf8", timeout: 5000 }
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

for (const { name, css, expectedExitCode, expectedStderr } of CASES) {
  test(`check-contrast.mjs: ${name} -> exit ${expectedExitCode}`, () => {
    const result = runCheckContrast(css);
    assert.equal(
      result.status,
      expectedExitCode,
      result.stdout + result.stderr
    );
    if (expectedStderr) {
      assert.ok(result.stderr.includes(expectedStderr), result.stderr);
    }
  });
}
