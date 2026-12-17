import { expect, it } from "vitest";
import { release } from "../src/client/geometry.js";
import { loadScene } from "../src/client/remote.js";
import { run } from "../src/engine/index.js";
import { contribution } from "../src/wire.js";
import { session, setup, signal } from "./tool-session.js";

const entry = import.meta.resolve("sculta-3d");
const box = { code: "base=box(40,30,5)", unit: "mm" } as const;
const history = [{ kind: "eval", ...box }] as const;
const base = { name: "base", size: [40, 30, 5], verts: 8, faces: 6, watertight: true };

it("reports model topology, not render triangles, for the preview", async () => {
  const result = await run(entry, { history, command: { kind: "preview" } }, signal);
  expect(result.statistics).toEqual([base]);
});

it("keeps preview statistics out of normal GLB exports", async () => {
  const result = await run(entry, { history, command: { kind: "export", format: "glb" } }, signal);
  expect(result).not.toHaveProperty("statistics");
});

it("does not store preview diagnostics in tool output or edits", async () => {
  const { call, model } = await setup();
  const result = await call("eval", box);
  expect(result).not.toHaveProperty("statistics");
  expect(model("default").records[0]).not.toHaveProperty("statistics");
});

const codec = contribution.descriptors.find((d) => d.method === "preview")?.result;
if (!codec) throw new ReferenceError("preview codec");

it.each(["history", "copy"] as const)("pairs statistics and bytes of a %s preview", async (source) => {
  const { call, scenes, create, panel, state } = await setup();
  const modelId = await create("test");
  await call("eval", box);
  await call("eval", { code: "base=box(3,3,3)" });
  const old = { modelId, revision: 1 };
  const target =
    source === "history"
      ? old
      : {
          modelId: await panel({ ...old, action: "duplicate", name: "copy" }),
          revision: 0,
        };
  const initial = state();
  const payload = await scenes.preview(session, target, signal);
  const attachments = new Map<string, Uint8Array>();
  const encoded = codec.encode(payload, (buffer, path) => {
    attachments.set(path.join("."), buffer);
    return null;
  });
  const value = codec.decode({ ...encoded, glb: attachments.get("glb") });
  const frame = await loadScene(Promise.resolve({ ok: true, value }), signal);
  try {
    expect(frame?.statistics.get("base")).toEqual(base);
    expect(frame?.unit).toBe("mm");
    expect(frame?.bounds.radius).toBeCloseTo(Math.hypot(40, 30, 5) / 2000, 7);
    expect(state()).toBe(initial);
  } finally {
    if (frame) release(frame.scene);
  }
});

it("loads the original preview payload without diagnostics", async () => {
  const { bytes } = await run(entry, { history, command: { kind: "export", format: "glb" } }, signal);
  const value = codec.decode({ glb: bytes });
  const frame = await loadScene(Promise.resolve({ ok: true, value }), signal);
  try {
    expect(frame?.parts.has("base")).toBe(true);
  } finally {
    if (frame) release(frame.scene);
  }
});

it("keeps valid fields but never guesses unknown units or uses another instance's stats", async () => {
  const { bytes } = await run(
    entry,
    {
      history: [
        { kind: "eval", code: 'base=box(1,1,1)\ninst(base, at=[(2,0,0),(4,0,0)], name="pin")', unit: "mm" },
      ],
      command: { kind: "preview" },
    },
    signal,
  );
  if (!bytes) throw new ReferenceError("GLB");
  const data = Buffer.from(bytes);
  const tag = '"sculta_unit":"mm"';
  const offset = data.indexOf(tag);
  if (offset === -1) throw new ReferenceError("unit");
  data.write(tag.replace("mm", "??"), offset);
  const value = codec.decode({
    glb: Uint8Array.from(data),
    statistics: [{ ...base, verts: -1, watertight: false }],
  });
  const frame = await loadScene(Promise.resolve({ ok: true, value }), signal);
  try {
    expect(frame?.parts.has("pin_0")).toBe(true);
    expect(frame?.statistics.has("pin_0")).toBe(false);
    expect(frame?.statistics.get("base")).toEqual({ name: "base", faces: 6, watertight: false });
  } finally {
    if (frame) release(frame.scene);
  }
});

it("matches intact diagnostics by name instead of array order", async () => {
  const { bytes } = await run(
    entry,
    {
      history: [{ kind: "eval", code: 'units("in")\nbase=box(40,30,5)\nbolt=cyl(1,3)' }],
      command: { kind: "preview" },
    },
    signal,
  );
  const value = codec.decode({
    glb: bytes,
    statistics: [{ name: "bolt", size: [1, 2, NaN], faces: 1.2 }, base],
  });
  const frame = await loadScene(Promise.resolve({ ok: true, value }), signal);
  try {
    expect(frame?.unit).toBe("in");
    expect(frame?.statistics.get("base")).toEqual(base);
    expect(frame?.statistics.get("bolt")).toEqual({ name: "bolt" });
  } finally {
    if (frame) release(frame.scene);
  }
});
