import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { z } from "zod";

const run = promisify(execFile);
const { BLENDER_BIN: blender } = process.env;

it.skipIf(!blender)(
  "keeps native edits live after moving the CLI export to a clean profile",
  async () => {
    const executable = z.string().refine(isAbsolute).parse(blender);
    const root = await mkdtemp(join(await realpath(tmpdir()), "matrix-"));
    try {
      const output = join(root, "original.blend");
      await run(
        process.execPath,
        ["dist/cli.js", "export", "tests/matrix.sculta", "--blender", executable, "--out", output],
        { timeout: 90_000 },
      );
      const home = join(root, "clean");
      await mkdir(home);
      const copy = join(home, "portable.blend");
      await copyFile(output, copy);
      await rm(output);

      const { stdout } = await run(
        executable,
        [
          "--background",
          "--factory-startup",
          "--disable-autoexec",
          "--offline-mode",
          copy,
          "--python-exit-code",
          "1",
          "--python",
          resolve("tests/edit-matrix.py"),
        ],
        {
          cwd: home,
          env: { HOME: home, TMPDIR: home, BLENDER_USER_RESOURCES: home },
          timeout: 60_000,
        },
      );
      const line = stdout.split(/\r?\n/).find((s) => s.startsWith("MATRIX="));
      expect(line, stdout).toBeDefined();
      const metrics = z
        .object({ blender: z.string(), volumes: z.record(z.string(), z.array(z.number()).min(2)) })
        .parse(JSON.parse(line?.slice(7) ?? "null"));
      expect(Object.keys(metrics.volumes)).toHaveLength(23);
      process.stdout.write(`${line}\n`);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  },
  160_000,
);
