import * as React from "react";
import { type Display, release } from "./geometry.js";
import { type ClientProps, loadScene, type SessionId } from "./remote.js";
import { defaults, retainParts } from "./selection.js";
import { type Pose, viewport } from "./viewport.js";

export type Props = ClientProps & {
  readonly sessionId: SessionId;
  readonly modelId: string;
  readonly revision: number;
  readonly empty: boolean;
  readonly history: boolean;
  readonly ids: readonly string[];
};
export function useFrame({ api, sessionId, modelId, revision, empty, history, ids }: Props) {
  const canvas = React.useRef<HTMLCanvasElement>(null);
  const surface = React.useRef<ReturnType<typeof viewport> | null>(null);
  const poses = React.useRef(new Map<string, Pose>());
  const [preferences, setPreferences] = React.useState(new Map<string, Display>());
  const options = preferences.get(modelId) ?? defaults;
  const change = (next: Display) => setPreferences((old) => new Map(old).set(modelId, next));
  const [failed, setFailed] = React.useState(false);
  const [attempt, retry] = React.useReducer((n) => n + 1, 0);
  const [frame, setFrame] = React.useState<{
    readonly names: readonly string[];
    readonly revision: number;
  }>();
  const [error, setError] = React.useState<string>();
  const inspected = history ? revision : null;
  React.useLayoutEffect(() => {
    const target = canvas.current;
    if (!target || failed) return;
    try {
      const instance = viewport(target, () => setFailed(true));
      surface.current = instance;
      return () => {
        surface.current = null;
        instance.dispose();
      };
    } catch (reason) {
      if (!(reason instanceof Error)) throw reason;
      setFailed(true);
      return;
    }
  }, [failed]);
  React.useLayoutEffect(() => {
    for (const id of poses.current.keys()) if (!ids.includes(id)) poses.current.delete(id);
    if ([...preferences.keys()].some((id) => !ids.includes(id)))
      setPreferences(new Map([...preferences].filter(([id]) => ids.includes(id))));
  }, [ids, preferences]);
  const request = React.useMemo(
    () => ({ sessionId, modelId, revision, attempt }),
    [sessionId, modelId, revision, attempt],
  );
  React.useLayoutEffect(() => {
    const instance = surface.current;
    if (!instance || failed) return;
    setFrame(undefined);
    setError(undefined);
    if (empty && inspected === null) {
      poses.current.delete(modelId);
      setPreferences((old) => new Map(old).set(modelId, retainParts(old.get(modelId) ?? defaults, [])));
    }
    return () => {
      const pose = instance.snapshot();
      if (pose && inspected === null) poses.current.set(modelId, pose);
      if (surface.current === instance) instance.clear();
    };
  }, [modelId, inspected, empty, failed]);
  React.useLayoutEffect(() => {
    const instance = surface.current;
    if (!instance || failed || empty) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError(undefined);
    const update = async () => {
      try {
        const model = await loadScene(
          api.preview(request.sessionId, request.modelId, request.revision, signal),
          signal,
        );
        if (!model) return;
        if (signal.aborted) {
          release(model.scene);
          return;
        }
        const names = [...model.parts.keys()];
        instance.show(
          model,
          history ? undefined : (instance.snapshot() ?? poses.current.get(request.modelId)),
        );
        if (!history)
          setPreferences((old) =>
            new Map(old).set(request.modelId, retainParts(old.get(request.modelId) ?? defaults, names)),
          );
        setFrame({ names, revision: request.revision });
      } catch (reason) {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void update();
    return () => controller.abort();
  }, [api, request, history, failed, empty]);
  React.useLayoutEffect(() => {
    if (frame) surface.current?.update(options);
  }, [frame, options]);
  return { options, change, frame, error, canvas, surface, failed, setFailed, retry };
}
