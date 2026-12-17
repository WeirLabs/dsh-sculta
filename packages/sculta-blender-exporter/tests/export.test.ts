import { execFile } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it, onTestFinished } from "vitest";
import { analyze, exportBlend } from "../src/index.js";
import { analysisSchema } from "../src/plan.js";

const run = promisify(execFile);
const { BLENDER_BIN: blender } = process.env;
const plate = "plate=box(4,2,0.4)|cut(cyl(0.5,1))";
const mixture = `${plate}\ncap=box(1,1,1)|inset(top,0.1,depth=0.05)\npin=cyl(0.25,2)`;
async function project() {
  const dir = await mkdtemp(join(await realpath(tmpdir()), "blend-cli-"));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const source = join(dir, "history.json");
  const history = {
    schemaVersion: 1,
    engineVersion: "0.4.7",
    steps: [{ kind: "eval", code: mixture }],
  } as const;
  await writeFile(source, JSON.stringify(history));
  return { source, history, out: join(dir, "test.blend") };
}
it("uses the same history, scope and approval keys on both surfaces", async () => {
  const { source, history } = await project();
  const { stdout } = await run(process.execPath, ["dist/cli.js", "analyze", source, "--part", "cap"]);
  expect(analysisSchema.parse(JSON.parse(stdout))).toEqual(await analyze({ source: history, part: "cap" }));
});
it("returns a nonzero structured error without leaking a file or widening the scope", async () => {
  const { source } = await project();
  await expect(
    run(process.execPath, ["dist/cli.js", "analyze", source, "--part", "absent"]),
  ).rejects.toMatchObject({ code: 1, stdout: "", stderr: expect.stringContaining('"code":"SCOPE"') });
});
it.each(["decimate(ratio=0.5)", "remesh(voxel_size=0.25)", "bevel(vertical,0.2)|shell(0.1)", "mirror(x)"])(
  "identifies a non-equivalent %s without discarding its sibling",
  async (op) => {
    const { parts } = await analyze({ source: `${plate}\nother=box(4,2,1)|${op}` });
    expect(parts).toMatchObject([
      { name: "other", state: "needsBake", loss: { line: 2 } },
      { name: "plate", state: "editable", operations: ["cut"] },
    ]);
  },
);
it.skipIf(!blender)(
  "delivers mixed and entirely static results only by explicit ID",
  async () => {
    const input = { source: mixture };
    const analysis = await analyze(input);
    const allowBake = analysis.parts.filter((p) => p.state === "needsBake").map((p) => p.id);
    const output = await exportBlend(input, { blender: blender ?? "", allowBake });
    expect(output.report.parts).toMatchObject([
      { name: "cap", state: "baked", loss: { op: "inset" } },
      { name: "pin", state: "base" },
      { name: "plate", state: "editable", operations: ["cut"] },
    ]);
    expect(output.distances.every((d) => d !== null && d < 1e-5)).toBe(true);
  },
  60000,
);
it.skipIf(!blender)(
  "identifies an entirely baked single-part selection",
  async () => {
    const input = { source: mixture, part: "cap" };
    const analysis = await analyze(input);
    const output = await exportBlend(input, {
      blender: blender ?? "",
      allowBake: analysis.parts.map((p) => p.id),
    });
    expect(output.report.parts).toMatchObject([{ name: "cap", state: "baked", operations: [] }]);
    expect(output.report.allBaked).toBe(true);
  },
  60000,
);
it.skipIf(!blender)(
  "publishes new files atomically even with two concurrent CLI writers",
  async () => {
    const { source, out } = await project();
    const args = [
      "dist/cli.js",
      "export",
      source,
      "--part",
      "plate",
      "--blender",
      blender ?? "",
      "--out",
      out,
    ];
    const results = await Promise.allSettled([run(process.execPath, args), run(process.execPath, args)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected")).toMatchObject({
      reason: { code: 1, stderr: expect.stringContaining('"WRITE"') },
    });
    expect((await readFile(out)).toString("ascii", 0, 7)).toBe("BLENDER");
  },
  90000,
);
it.skipIf(!blender)(
  "does not overwrite existing destinations",
  async () => {
    const { source, out } = await project();
    await writeFile(out, "existing");
    await expect(
      run(process.execPath, [
        "dist/cli.js",
        "export",
        source,
        "--part",
        "plate",
        "--blender",
        blender ?? "",
        "--out",
        out,
      ]),
    ).rejects.toMatchObject({ code: 1 });
    expect(await readFile(out, "utf8")).toBe("existing");
  },
  60000,
);
