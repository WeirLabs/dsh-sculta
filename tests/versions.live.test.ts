import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { probe } from "../src/engine/index.js";
import { Versions } from "../src/versions/index.js";

const { SCULTA_LIVE } = process.env;
it.runIf(SCULTA_LIVE === "1")(
  "keeps both official engines usable offline after switching and restarting",
  async () => {
    const root = await mkdtemp(join(tmpdir(), "sculta-live-"));
    const signal = AbortSignal.timeout(55000);
    const manager = new Versions(root, probe);
    const version = "0.4.6";
    try {
      const original = await manager.resolve();
      await probe(original.entry, signal);
      await manager.perform({ action: "install", version }, signal);
      await manager.perform({ action: "switch", version }, signal);
      const stop = new AbortController();
      const interrupted = new Versions(root, async (entry, signal) => {
        await probe(entry, signal);
        stop.abort();
      });
      await expect(
        interrupted.perform({ action: "update", version: original.version }, stop.signal),
      ).rejects.toThrow(/cancelled/);
      vi.stubGlobal("fetch", () => Promise.reject(new TypeError("offline")));
      const restarted = new Versions(root, probe);
      const exact = await restarted.resolve();
      expect(exact.version).toBe(version);
      await probe(exact.entry, signal);
      restarted.pin("session", version);
      const rollback = restarted.perform({ action: "switch", version: original.version }, signal);
      const removal = manager.perform({ action: "remove", version }, signal);
      await expect(rollback).resolves.toMatchObject({ current: "0.4.7", inUse: [version] });
      await expect(removal).rejects.toThrow(/in use/);
      await expect(restarted.resolve(version)).resolves.toEqual(exact);
    } finally {
      vi.unstubAllGlobals();
      await rm(root, { recursive: true, force: true });
    }
  },
  60000,
);
