import { renameSync } from "node:fs";
import { lstat, mkdir, mkdtemp, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import semver from "semver";
import { z } from "zod";
import { compatible, digest, type Release, runtimeFiles, unpack, VersionError } from "./registry.js";

export const baseline = "0.4.7";
export type Probe = (entry: string, signal: AbortSignal) => Promise<void>;
const receipt = z.object({ version: compatible, hashes: z.record(z.enum(runtimeFiles), z.string()) });

async function regular(path: string) {
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || info.size > 8 * 1024 * 1024)
    throw new VersionError("Unsafe Sculta file. Repair private runtime storage.");
  return readFile(path);
}

async function directory(path: string) {
  if (!(await lstat(path)).isDirectory())
    throw new VersionError("Unsafe Sculta directory. Repair private runtime storage.");
}

export class Storage {
  readonly root: string;
  readonly probe: Probe;
  constructor(root: string, probe: Probe) {
    this.root = root;
    this.probe = probe;
  }
  async status() {
    await mkdir(this.root, { recursive: true, mode: 0o700 });
    await directory(this.root);
    const entries = await readdir(this.root, { withFileTypes: true });
    const installed = [baseline];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === baseline || !compatible.safeParse(entry.name).success)
        continue;
      const files = await readdir(join(this.root, entry.name), { withFileTypes: true });
      if (files.some((file) => file.isFile() && file.name === "receipt.json")) installed.push(entry.name);
    }
    installed.sort(semver.rcompare);
    const current = entries.some((e) => e.name === "current")
      ? compatible.parse((await regular(join(this.root, "current"))).toString())
      : baseline;
    return { installed, current };
  }
  async entry(version: string) {
    if (version === baseline) {
      try {
        const url = import.meta.resolve("sculta-3d");
        const pkg = z.object({ name: z.literal("sculta-3d"), version: z.literal(baseline) });
        pkg.parse(JSON.parse(await readFile(new URL("../package.json", url), "utf8")));
        await lstat(new URL(url));
        return url;
      } catch {
        throw new VersionError(
          "Sculta baseline unavailable. Reinstall the plugin with production dependencies.",
        );
      }
    }
    const dir = join(this.root, compatible.parse(version));
    try {
      await directory(dir);
      const record = receipt.parse(JSON.parse((await regular(join(dir, "receipt.json"))).toString()));
      if (record.version !== version) throw new VersionError("Sculta receipt mismatch.");
      await directory(join(dir, "lib"));
      await directory(join(dir, "wasm"));
      for (const path of runtimeFiles) {
        if (digest(await regular(join(dir, path))) !== record.hashes[path])
          throw new VersionError("Sculta file integrity mismatch.");
      }
      return pathToFileURL(join(dir, "lib/index.mjs")).href;
    } catch {
      throw new VersionError(`Sculta ${version} is missing or damaged. Reinstall that exact version.`);
    }
  }
  async verify(entry: string, signal: AbortSignal) {
    signal.throwIfAborted();
    try {
      await this.probe(entry, signal);
    } catch {
      throw new VersionError(
        "Sculta compatibility probe failed. Choose another release or repair the plugin.",
      );
    }
    signal.throwIfAborted();
  }
  async publish(release: Release, signal: AbortSignal) {
    const files = await unpack(release, signal);
    const stage = await mkdtemp(join(this.root, ".stage-"));
    const target = join(this.root, release.version);
    let published = false;
    try {
      for (const { path, content } of files) {
        const dest = join(stage, path);
        await mkdir(dirname(dest), { recursive: true, mode: 0o700 });
        await writeFile(dest, content, { flag: "wx", mode: 0o600, signal });
      }
      const hashes = Object.fromEntries(files.map((file) => [file.path, digest(file.content)]));
      await writeFile(join(stage, "receipt.json"), JSON.stringify({ version: release.version, hashes }), {
        flag: "wx",
        mode: 0o600,
        signal,
      });
      await this.verify(pathToFileURL(join(stage, "lib/index.mjs")).href, signal);
      await rename(stage, target);
      published = true;
    } finally {
      if (!published) await rm(stage, { recursive: true, force: true });
    }
  }
  async select(version: string, signal: AbortSignal) {
    const stage = await mkdtemp(join(this.root, ".select-"));
    try {
      const pointer = join(stage, "current");
      await writeFile(pointer, version, { flag: "wx", mode: 0o600, signal, flush: true });
      signal.throwIfAborted();
      await rename(pointer, join(this.root, "current"));
    } finally {
      await rm(stage, { recursive: true, force: true });
    }
  }
  async remove(version: string, pins: ReadonlyMap<string, string>, signal: AbortSignal) {
    const dir = join(this.root, compatible.parse(version));
    await directory(dir);
    const record = receipt.parse(JSON.parse((await regular(join(dir, "receipt.json"))).toString()));
    if (record.version !== version)
      throw new VersionError("Cannot remove a directory without a valid Sculta receipt.");
    const trash = await mkdtemp(join(this.root, ".remove-"));
    try {
      signal.throwIfAborted();
      // No yield between the final reference check and detaching the directory.
      if ([...pins.values()].includes(version))
        throw new VersionError("Sculta version in use. Clear its active scenes first.");
      renameSync(dir, join(trash, "runtime"));
    } finally {
      await rm(trash, { recursive: true, force: true });
    }
  }
}
