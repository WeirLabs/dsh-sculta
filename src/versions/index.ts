import { resolve as absolute } from "node:path";
import semver from "semver";
import { z } from "zod";
import { compatible, releases, VersionError } from "./registry.js";
import { baseline, type Probe, Storage } from "./storage.js";

export const versionRequest = z
  .strictObject({
    action: z.enum(["list", "check", "install", "update", "switch", "remove"]),
    version: compatible.optional(),
  })
  .refine(
    ({ action, version }) => !["install", "switch", "remove"].includes(action) || version !== undefined,
    "Specify an exact compatible version.",
  );
export type VersionRequest = Readonly<z.infer<typeof versionRequest>>;
export type VersionStatus = {
  readonly baseline: string;
  readonly current: string;
  readonly installed: readonly string[];
  readonly inUse: readonly string[];
  readonly available: readonly string[];
};

// All host entry points for the same profile share one ordered writer and live pin set.
const profiles = new Map<string, { queue: Promise<void>; readonly pins: Map<string, string> }>();

export class Versions {
  readonly #store: Storage;
  readonly #profile;
  constructor(root: string, probe: Probe) {
    const path = absolute(root);
    this.#store = new Storage(path, probe);
    this.#profile = profiles.get(path) ?? { queue: Promise.resolve(), pins: new Map<string, string>() };
    profiles.set(path, this.#profile);
  }
  pin(sessionId: string, version: string | undefined): void {
    if (version === undefined) this.#profile.pins.delete(sessionId);
    else this.#profile.pins.set(sessionId, compatible.parse(version));
  }
  async #serial<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.#profile.queue.then(operation);
    this.#profile.queue = pending.then(
      () => undefined,
      () => undefined,
    );
    try {
      return await pending;
    } catch (error) {
      if (error instanceof VersionError) throw error;
      throw new VersionError(
        "Cannot access Sculta runtime data. Check private storage permissions or repair the plugin.",
      );
    }
  }
  async resolve(version?: string): Promise<{ readonly version: string; readonly entry: string }> {
    return this.#serial(async () => {
      const { current } = await this.#store.status();
      const exact = version ?? current;
      if (!compatible.safeParse(exact).success)
        throw new VersionError("Unsupported Sculta version. Restore the compatible plugin for this scene.");
      return { version: exact, entry: await this.#store.entry(exact) };
    });
  }
  async perform(input: VersionRequest, signal: AbortSignal): Promise<VersionStatus> {
    const parsed = versionRequest.safeParse(input);
    if (!parsed.success) throw new VersionError("Specify a stable Sculta version >=0.4.6 and <0.5.0.");
    return this.#serial(async () => {
      try {
        signal.throwIfAborted();
        return await this.#execute(parsed.data, signal);
      } catch (error) {
        if (signal.aborted) throw new VersionError("Sculta version operation cancelled.");
        throw error;
      }
    });
  }
  async #execute({ action, version }: VersionRequest, signal: AbortSignal): Promise<VersionStatus> {
    const { installed, current } = await this.#store.status();
    const status = (selected = current, available: readonly string[] = []): VersionStatus => ({
      baseline,
      current: selected,
      installed,
      inUse: [...new Set(this.#profile.pins.values())].sort(semver.rcompare),
      available,
    });
    switch (action) {
      case "list":
        return status();
      case "check":
        return status(
          current,
          (await releases(signal)).map((v) => v.version),
        );
      case "install":
      case "update": {
        const all = await releases(signal);
        const target = version ? all.find((v) => v.version === version) : all[0];
        if (!target) throw new VersionError("No matching Sculta release. Check available versions.");
        const next = target.version;
        if (action === "update" && semver.lt(next, current))
          throw new VersionError("Use Switch to roll back to an older Sculta release.");
        if (installed.includes(next)) {
          await this.#store.verify(await this.#store.entry(next), signal);
        } else {
          await this.#store.publish(target, signal);
          installed.push(next);
          installed.sort(semver.rcompare);
        }
        if (action === "install") return status();
        await this.#store.select(next, signal);
        return status(next);
      }
      case "switch": {
        if (!version || !installed.includes(version))
          throw new VersionError("Install that Sculta version before switching.");
        await this.#store.verify(await this.#store.entry(version), signal);
        await this.#store.select(version, signal);
        return status(version);
      }
      case "remove": {
        if (!version || !installed.includes(version))
          throw new VersionError("Sculta version is not installed.");
        if (version === baseline || version === current)
          throw new VersionError("The baseline and current version are protected. Switch first.");
        await this.#store.remove(version, this.#profile.pins, signal);
        installed.splice(installed.indexOf(version), 1);
        return status();
      }
      default:
        return action satisfies never;
    }
  }
}
