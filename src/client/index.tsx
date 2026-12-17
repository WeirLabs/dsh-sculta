import * as React from "react";
import en from "../../locale/en.json";
import zh from "../../locale/zh.json";
import { contribution } from "../wire.js";
import { projectionKey, workspaceView } from "../workspace-api.js";
import { Blender } from "./blender.js";
import { FbxReviewContext } from "./fbx.js";
import type { Copy, Remote, SessionId } from "./remote.js";
import { Settings } from "./settings.js";
import { Cube, styles } from "./style.js";
import { Workspace } from "./workspace.js";

const id = contribution.package;
export const inject = ["remote", "slots", "locale", "sidebarRightTabs"];
type Dispose = () => void;
interface SlotProps {
  readonly sessionId: SessionId;
  useProjection(key: string): unknown;
  useAccess(key: string): boolean;
}
interface ConfigProps {
  useRemoteAccess(key: string): boolean;
}
interface Context {
  readonly remote: Remote;
  get(name: "remote.sculta"): Remote["sculta"] | undefined;
  effect(setup: () => Dispose): Dispose;
  readonly locale: {
    register(ns: string, dicts: Record<"zh" | "en", typeof en.ui>): Dispose;
    bind(ns: string): Copy;
    subscribe(callback: () => void): Dispose;
    getSnapshot(): unknown;
  };
  readonly sidebarRightTabs: {
    register(def: {
      readonly id: string;
      readonly kind: string;
      readonly title: () => string;
      readonly guide: readonly {
        readonly id: string;
        readonly order: number;
        readonly title: () => string;
        readonly description: () => string;
        readonly icon: typeof Cube;
      }[];
    }): Dispose;
  };
  readonly slots: {
    inject(name: string, setup: () => Dispose): Dispose;
    register<P>(slot: { readonly name: string; readonly key: string }, component: React.FC<P>): Dispose;
  };
}

export async function apply(ctx: Context) {
  const unmount = await ctx.remote.$mount(contribution);
  ctx.effect(() => unmount);
  // The gateway mounts this namespace in a sibling fiber, not under our 'remote' injection.
  const api = ctx.get("remote.sculta");
  if (!api) throw new ReferenceError("remote.sculta");
  ctx.effect(() => ctx.locale.register(id, { en: en.ui, zh: zh.ui }));
  const t = ctx.locale.bind(id);
  const title = () => t("title");
  ctx.effect(() =>
    ctx.sidebarRightTabs.register({
      id,
      kind: id,
      title,
      guide: [{ id: "scene", order: 60, title, description: () => t("guide"), icon: Cube }],
    }),
  );
  const tab = "sidebar.right.pane.tab";
  const config = "plugins.bundle.config";
  ctx.slots.inject(tab, () =>
    ctx.slots.register<SlotProps>({ name: tab, key: id }, (props) => <Body {...props} ctx={ctx} api={api} />),
  );
  ctx.slots.inject(config, () =>
    ctx.slots.register<ConfigProps>({ name: config, key: id }, (props) => (
      <Page {...props} ctx={ctx} api={api} />
    )),
  );
}
function useCopy(ctx: Context) {
  React.useSyncExternalStore(
    (callback) => ctx.locale.subscribe(callback),
    () => ctx.locale.getSnapshot(),
  );
  return ctx.locale.bind(id);
}
type Services = { readonly ctx: Context; readonly api: Remote["sculta"] };
function Body({ ctx, api, sessionId, useProjection, useAccess }: SlotProps & Services) {
  const t = useCopy(ctx);
  const access = useAccess("sculta/preview");
  const writable = useAccess("sculta/act");
  const details = useAccess("sculta/details");
  const canReview = useAccess("sculta/blendReview");
  const canReviewFbx = useAccess("sculta/fbxReview");
  const projection = useProjection(projectionKey);
  const view = workspaceView.safeParse(projection);
  return (
    <section className="sculta sculta-preview">
      <style>{styles}</style>
      {access && details ? (
        view.success ? (
          <FbxReviewContext.Provider
            value={canReviewFbx ? (input, signal) => api.fbxReview(sessionId, input, signal) : undefined}
          >
            <Workspace
              key={sessionId}
              sessionId={sessionId}
              t={t}
              api={api}
              workspace={view.data}
              writable={writable}
              canReview={canReview}
            />
          </FbxReviewContext.Provider>
        ) : (
          <div className="sculta-center">{t(projection == null ? "projection" : "mismatch")}</div>
        )
      ) : (
        <div className="sculta-center">{t("denied")}</div>
      )}
    </section>
  );
}
function Page({ ctx, api, useRemoteAccess }: ConfigProps & Services) {
  const t = useCopy(ctx);
  const access = useRemoteAccess("sculta/versions");
  const blender = useRemoteAccess("sculta/blender");
  return (
    <section className="sculta sculta-settings">
      <style>{styles}</style>
      {access ? <Settings t={t} api={api} /> : t("denied")}
      {blender && <Blender t={t} api={api} />}
    </section>
  );
}
