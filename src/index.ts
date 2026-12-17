import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Blender, type BlenderContext } from "./blender/index.js";
import { type CommandContext, registerCommands, unconfirmed } from "./commands.js";
import { probe } from "./engine/index.js";
import { EngineError } from "./engine/protocol.js";
import { Operations } from "./operations.js";
import { type Handle, projection, type Session } from "./projection.js";
import { Scenes } from "./scenes.js";
import { registerTools, type ToolContext } from "./tools.js";
import { type VersionRequest, Versions } from "./versions/index.js";
import { baseline } from "./versions/storage.js";
import { contribution } from "./wire.js";
import {
  type Action,
  type ActionResult,
  type BlenderInput,
  type BlendRequest,
  blendRequest,
  type FbxRequest,
  fbxRequest,
} from "./workspace-api.js";

export const inject = [
  "tools",
  "sessions",
  "sessionProjections",
  "typert",
  "fs",
  "sandboxPolicy",
  "agents",
  "commands",
];
interface Host extends ToolContext, CommandContext {
  on: ToolContext["on"] & ((name: "session/created", fn: (session: Session) => void) => unknown);
  get(key: "approval"): ReturnType<ToolContext["get"]>;
  get(key: "subprocess"): BlenderContext["subprocess"];
  readonly sessions: { get(id: string): Session | undefined; list(): readonly Session[] };
  readonly sessionProjections: {
    register(definition: typeof projection): Promise<Handle>;
    onChanged(fn: (session: Session, key: string) => void): () => void;
  };
  readonly typert: {
    register(definition: {
      readonly package: string;
      readonly face: "host";
      readonly schemas: readonly never[];
      readonly model: {
        readonly services: readonly never[];
        readonly events: readonly never[];
        readonly objects: readonly never[];
      };
      readonly invocations: typeof contribution.descriptors;
    }): unknown;
  };
  provide(name: "sculta", value: ScultaRemote): () => void;
  effect(start: () => () => void): unknown;
}

class ScultaRemote {
  readonly typertRemote = Object.freeze({ service: this, serviceKey: "sculta", namespace: "sculta" });
  readonly dispatch: ReturnType<typeof registerCommands>;
  constructor(
    readonly ctx: Host,
    readonly scenes: Scenes,
  ) {
    this.dispatch = registerCommands(ctx);
  }
  versions(input: VersionRequest, signal: AbortSignal) {
    return this.scenes.versions.perform(input, AbortSignal.any([signal, this.scenes.signal]));
  }
  session(sessionId: string) {
    const session = this.ctx.sessions.get(sessionId);
    if (!session) throw new EngineError("runtime", "Open this session before previewing it.");
    return session;
  }
  preview(sessionId: string, modelId: string, revision: number, signal: AbortSignal) {
    return this.scenes.preview(this.session(sessionId), { modelId, revision }, signal);
  }
  details(sessionId: string, modelId: string, revision: number, offset: number, signal: AbortSignal) {
    const session = this.session(sessionId);
    const target = this.scenes.target(session, modelId, revision);
    return this.scenes.schedule(session, { signal }, (joined) => this.scenes.details(target, offset, joined));
  }
  blendReview(sessionId: string, input: BlendRequest, signal: AbortSignal) {
    const session = this.session(sessionId);
    const target = blendRequest.parse(input);
    return this.scenes.schedule(session, { signal }, (joined) =>
      this.scenes.reviews.panel(new Operations(this.ctx, this.scenes), { session, signal: joined }, target),
    );
  }
  fbxReview(sessionId: string, input: FbxRequest, signal: AbortSignal) {
    const session = this.session(sessionId);
    const target = fbxRequest.parse(input);
    return this.scenes.schedule(session, { signal }, (joined) =>
      this.scenes.reviews.fbxPanel(
        new Operations(this.ctx, this.scenes),
        { session, signal: joined },
        target,
      ),
    );
  }
  blender(input: BlenderInput, signal: AbortSignal) {
    if (!this.scenes.blender) throw new EngineError("runtime", "Blender unavailable");
    return this.scenes.blender.settings(input, AbortSignal.any([signal, this.scenes.signal]));
  }
  act(sessionId: string, input: Action, signal: AbortSignal) {
    const session = this.session(sessionId);
    return this.scenes.schedule(session, { signal }, async (joined) => {
      const workspace = new Operations(this.ctx, this.scenes);
      let response: ActionResult | undefined;
      const before = this.scenes.handle.stateOf(session).view.serial;
      await this.dispatch(sessionId, joined, async (active, request) => {
        const result = await workspace.perform({ session: active, signal: request }, input);
        response = result.response;
        return JSON.stringify({ workspace: 1, event: result.event });
      });
      if (!response || this.scenes.handle.stateOf(session).view.serial <= before)
        throw new EngineError("runtime", unconfirmed);
      return response;
    });
  }
}
export async function apply(ctx: Host) {
  const { DSH_PROFILE_DIR, DSH_PROFILE } = process.env;
  const profile = DSH_PROFILE_DIR ?? DSH_PROFILE ?? "default";
  const id = createHash("sha256").update(profile).digest("hex").slice(0, 24);
  const root = join(homedir(), ".dsh-sculta", id);
  const versions = new Versions(root, probe);
  const handle = await ctx.sessionProjections.register(projection);
  const scenes = new Scenes(versions, handle, new Blender(root, { subprocess: ctx.get("subprocess") }));
  ctx.effect(() => () => {
    scenes.dispose();
    for (const session of ctx.sessions.list()) scenes.close(session);
  });
  const base = await versions.resolve(baseline);
  await probe(base.entry, scenes.signal);
  for (const session of ctx.sessions.list()) scenes.sync(session);
  ctx.on("session/created", (session) => scenes.sync(session));
  ctx.on("session/disposed", (session) => scenes.close(session));
  ctx.sessionProjections.onChanged((session, key) => {
    if (key === projection.key) scenes.sync(session);
  });
  ctx.provide("sculta", new ScultaRemote(ctx, scenes));
  ctx.typert.register({
    package: contribution.package,
    face: "host",
    schemas: [],
    model: { services: [], events: [], objects: [] },
    invocations: contribution.descriptors,
  });
  registerTools(ctx, scenes);
}
