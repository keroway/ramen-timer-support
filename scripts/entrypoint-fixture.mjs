// 検査スクリプトを実パスとシンボリックリンク経由の両方で起動するテスト用の補助 (#288)。

import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

// リポジトリの検査に必要な部分と html を一時ディレクトリに置き、script を起動する。
// mutate は起動前に dist/ を書き換える (#392)。
export function runViaBothPaths(t, script, html, mutate) {
  // macOS の tmpdir はそれ自体がリンクなので、実パスに解決してから使う。
  const base = realpathSync(mkdtempSync(join(tmpdir(), "entry-")));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const real = join(base, "real");
  const alias = join(base, "alias");
  for (const name of ["scripts", "public", "astro.config.mjs"]) {
    cpSync(join(ROOT, name), join(real, name), { recursive: true });
  }
  mkdirSync(join(real, "dist"));
  writeFileSync(join(real, "dist", "index.html"), html);
  // astro build と同じく public/_headers を dist/ に置く。
  cpSync(join(real, "public", "_headers"), join(real, "dist", "_headers"));
  mutate?.(join(real, "dist"));
  symlinkSync(real, alias, "dir");
  return [real, alias].map((dir) =>
    spawnSync(process.execPath, [join(dir, "scripts", script)], {
      encoding: "utf8",
    })
  );
}
