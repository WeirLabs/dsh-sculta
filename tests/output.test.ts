import { posix } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { type OutputContext, type OutputExecution, publishExport, writeExport } from "../src/output/index.js";

const session = { id: "session-a" };
const exec = { agent: { session }, signal: new AbortController().signal };
const file = { path: "part.glb", format: "glb", bytes: Uint8Array.of(0, 255, 13, 10, 128) };
const policy = {
  mode: "workspace-write",
  workspaceRoot: "/work",
  sessionId: session.id,
  additionalWritableRoots: ["/work-other"],
} as const;
const target = (path: string) => ({ targetKey: `opaque:${path}`, displayPath: path });

function fixture() {
  const fs = {
    resolve: vi.fn<OutputContext["fs"]["resolve"]>(async (path, options) =>
      target(posix.resolve(options.cwd, path)),
    ),
    contains: (root, entry) => entry.displayPath.startsWith(`${root.displayPath}/`),
    lstat: vi.fn<OutputContext["fs"]["lstat"]>(async () => undefined),
    writeBytes: vi.fn<OutputContext["fs"]["writeBytes"]>().mockResolvedValue({ operation: "create" }),
  } satisfies OutputContext["fs"];
  const sandboxPolicy = { resolve: vi.fn<OutputContext["sandboxPolicy"]["resolve"]>(() => policy) };
  return { fs, sandboxPolicy };
}

describe.each(["tool", "session"])("%s publication", (route) => {
  const save = (ctx: OutputContext, output: typeof file, signal = exec.signal) =>
    route === "tool"
      ? writeExport(ctx, { ...exec, signal }, output)
      : publishExport(ctx, { session, signal }, output);

  it.each([0, 32 * 1024 * 1024 + 1])("rejects %i bytes before filesystem access", async (length) => {
    const ctx = fixture();
    await expect(save(ctx, { ...file, bytes: new Uint8Array(length) })).rejects.toMatchObject({
      code: "EXPORT_SIZE",
    });
    expect(ctx.fs.resolve).not.toHaveBeenCalled();
  });

  it("stops publication if session closure or deletion aborts during path resolution", async () => {
    const ctx = fixture();
    const controller = new AbortController();
    ctx.fs.lstat.mockImplementationOnce(async () => {
      controller.abort();
      return undefined;
    });
    await expect(save(ctx, file, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
  });

  it.each(["glb", "obj", "stl", "step", "stp", "3mf", "svg", "png", "fbx", "blend"])(
    "publishes exact %s bytes under the current session policy",
    async (format) => {
      const ctx = fixture();
      ctx.fs.lstat.mockResolvedValueOnce({ type: "directory" });
      const path = `模型/model.${format}`;

      const result = await save(ctx, { ...file, path, format });

      expect(result).toBe(path);
      expect(ctx.sandboxPolicy.resolve).toHaveBeenCalledWith({ session });
      expect(ctx.fs.writeBytes).toHaveBeenCalledExactlyOnceWith(
        target(`/work/${path}`),
        file.bytes,
        { kind: "createIfAbsent" },
        exec.signal,
        policy,
      );
    },
  );

  it.each([
    "../out.glb",
    "a/../out.glb",
    "./out.glb",
    "/tmp/out.glb",
    "C:/out.glb",
    "a\\out.glb",
    "//share/out.glb",
    "a//out.glb",
    "a\0.glb",
    ".. /out.glb",
    "a:b.glb",
    "nul.glb",
    "out.step",
    "out.glb.js",
    ".glb",
  ])("rejects %j before filesystem access", async (path) => {
    const ctx = fixture();

    const result = save(ctx, { ...file, path });

    await expect(result).rejects.toMatchObject({ code: "EXPORT_PATH" });
    expect(ctx.fs.resolve).not.toHaveBeenCalled();
    expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
  });

  it.each([
    { ...policy, mode: "read-only" as const },
    { ...policy, sessionId: "session-b" },
  ])("rejects unauthorized policy before publication", async (denied) => {
    const ctx = fixture();
    ctx.sandboxPolicy.resolve.mockReturnValue(denied);

    const result = save(ctx, file);

    await expect(result).rejects.toMatchObject({ code: "EXPORT_DENIED" });
    expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
  });

  it.each(["part.glb", "link/sub/part.glb"])(
    "refuses a symlink at the first component of %s",
    async (path) => {
      const ctx = fixture();
      ctx.fs.lstat.mockResolvedValueOnce({ type: "symlink" });

      const result = save(ctx, { ...file, path });

      await expect(result).rejects.toMatchObject({ code: "EXPORT_PATH" });
      expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
    },
  );

  it("refuses a canonical escape even with full access", async () => {
    const ctx = fixture();
    ctx.sandboxPolicy.resolve.mockReturnValue({ ...policy, mode: "danger-full-access" });
    ctx.fs.resolve
      .mockResolvedValueOnce(target("/work"))
      .mockResolvedValueOnce(target("/work-other/part.glb"));

    const result = save(ctx, file);

    await expect(result).rejects.toMatchObject({ code: "EXPORT_PATH" });
    expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
  });

  it("refuses an existing file", async () => {
    const ctx = fixture();
    ctx.fs.lstat.mockResolvedValueOnce({ type: "file" });

    const result = save(ctx, file);

    await expect(result).rejects.toMatchObject({ code: "EXPORT_EXISTS" });
    expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
  });

  it.each([
    ["FS_NOT_OBSERVED", "EXPORT_EXISTS"],
    ["FS_SANDBOX_DENIED", "EXPORT_DENIED"],
    ["FS_UNSUPPORTED", "EXPORT_IO"],
  ])("never retries a provider failure %s without authorization", async (code, expected) => {
    const ctx = fixture();
    ctx.fs.writeBytes.mockRejectedValue(Object.assign(new Error("/private/provider/path"), { code }));

    const result = save(ctx, file);

    await expect(result).rejects.toMatchObject({
      code: expected,
      message: expect.not.stringContaining("/private/"),
    });
    expect(ctx.fs.writeBytes).toHaveBeenCalledTimes(1);
  });
});

it.each([{ signal: exec.signal }, { ...exec, host: { id: "other" } }] satisfies OutputExecution[])(
  "requires a local session",
  async (execution) => {
    const ctx = fixture();
    const result = writeExport(ctx, execution, file);
    await expect(result).rejects.toMatchObject({ code: "EXPORT_DENIED" });
    expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
  },
);

it("rejects remote sessions at the shared boundary", async () => {
  const ctx = fixture();
  const result = publishExport(ctx, { session, signal: exec.signal, host: { id: "remote" } }, file);
  await expect(result).rejects.toMatchObject({ code: "EXPORT_DENIED" });
  expect(ctx.fs.writeBytes).not.toHaveBeenCalled();
});
