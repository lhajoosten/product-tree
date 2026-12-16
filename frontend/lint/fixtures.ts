import { spawnSync } from "node:child_process";
import { copyFileSync, symlinkSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";

export function lintFixtures(files: Record<string, string>) {
  const cwd = mkdtempSync(join(tmpdir(), "design-lint-"));
  try {
    copyFileSync("oxlint.config.ts", join(cwd, "oxlint.config.ts"));
    symlinkSync(resolve("node_modules"), join(cwd, "node_modules"), "junction");
    mkdirSync(join(cwd, "lint"));
    for (const plugin of ["design", "features"])
      copyFileSync("lint/" + plugin + ".ts", join(cwd, "lint", plugin + ".ts"));
    function fixture(path: string, source: string) {
      const file = join(cwd, "src", path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, source);
    }
    for (const [path, source] of Object.entries(files)) fixture(path, source);
    const result = spawnSync(resolve("node_modules/.bin/oxlint"), ["-f", "json", "src"], {
      cwd,
      encoding: "utf8",
    });
    if (result.status !== 1) throw new Error(result.stderr + result.stdout);
    const { diagnostics } = z
      .object({
        diagnostics: z.array(
          z.object({ filename: z.string(), code: z.string(), message: z.string() }),
        ),
      })
      .parse(JSON.parse(result.stdout));
    return diagnostics.map((d) => ({
      ...d,
      filename: d.filename.replaceAll("\\", "/").slice("src/".length),
    }));
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
