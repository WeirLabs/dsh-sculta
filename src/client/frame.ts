import * as React from "react";
import { type Model, release } from "./geometry.js";
import {
  type Candidate,
  type Frame,
  forRequest,
  type Inspection,
  type Intent,
  inspectPart,
  type SavedView,
} from "./inspection.js";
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
  const preferences = React.useRef(new Map<string, SavedView>());
  const pending = React.useRef<{ readonly frame: Frame; readonly model: Model } | null>(null);
  const [displayed, setDisplayed] = React.useState<Inspection>();
  const [hover, setHover] = React.useState<string>();
  const act = React.useCallback((action: Intent) => {
    setDisplayed((view) => view && { frame: view.frame, options: inspectPart(view, action) });
    if (action.kind === "focus") surface.current?.focus(action.name);
  }, []);
  const [failed, setFailed] = React.useState(false);
  const [attempt, retry] = React.useReducer((n) => n + 1, 0);
  const [error, setError] = React.useState<string>();
  const inspected = history ? revision : null;
  React.useLayoutEffect(() => {
    const target = canvas.current;
    if (!target || failed) return;
    try {
      const instance = viewport(target, () => setFailed(true), {
        hover: setHover,
        pick(name, focus) {
          act(name ? { kind: focus ? "focus" : "select", name } : { kind: "clear" });
        },
      });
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
  }, [failed, act]);
  React.useLayoutEffect(() => {
    for (const id of poses.current.keys()) if (!ids.includes(id)) poses.current.delete(id);
    for (const id of preferences.current.keys()) if (!ids.includes(id)) preferences.current.delete(id);
  }, [ids]);
  const request = React.useMemo(
    () => ({ sessionId, modelId, revision, attempt, api, history, failed, empty }),
    [sessionId, modelId, revision, attempt, api, history, failed, empty],
  );
  const [candidate, queue] = React.useState<Candidate>();
  const inspection = forRequest(displayed, request, candidate);
  const options = inspection?.options ?? defaults;
  const frame = inspection?.frame;
  React.useLayoutEffect(() => {
    const instance = surface.current;
    setDisplayed(undefined);
    queue(undefined);
    setHover(undefined);
    setError(undefined);
    if (empty && inspected === null) {
      poses.current.delete(modelId);
      preferences.current.set(modelId, retainParts(preferences.current.get(modelId) ?? defaults, []));
    }
    if (!instance || failed) return;
    return () => {
      const pose = instance.snapshot();
      if (pose && inspected === null) poses.current.set(modelId, pose);
      if (surface.current === instance) instance.clear();
    };
  }, [modelId, inspected, empty, failed]);
  React.useLayoutEffect(() => {
    if (!surface.current || request.failed || request.empty) return;
    const controller = new AbortController();
    const { signal } = controller;
    setError(undefined);
    const update = async () => {
      try {
        const model = await loadScene(
          request.api.preview(request.sessionId, request.modelId, request.revision, signal),
          signal,
        );
        if (!model) return;
        if (signal.aborted) {
          release(model.scene);
          return;
        }
        const { names, groups, ancestors, ambiguous, unit, statistics } = model;
        const frame = {
          names,
          groups,
          ancestors,
          ambiguous,
          unit,
          statistics,
          revision: request.revision,
          modelId: request.modelId,
          history: request.history,
        };
        const saved = preferences.current.get(request.modelId) ?? defaults;
        // The layout effect takes ownership when React commits the matching inspector.
        pending.current = { frame, model };
        queue({ request, frame, saved });
      } catch (reason) {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void update();
    return () => {
      controller.abort();
      if (pending.current) {
        release(pending.current.model.scene);
        pending.current = null;
      }
    };
  }, [request]);
  React.useLayoutEffect(() => {
    const instance = surface.current;
    if (!inspection || !instance) return;
    const { frame, options } = inspection;
    if (pending.current?.frame === frame) {
      const { model } = pending.current;
      pending.current = null;
      const pose = frame.history ? undefined : (instance.snapshot() ?? poses.current.get(frame.modelId));
      instance.show(model, pose, options);
      setDisplayed(inspection);
      queue(undefined);
    } else {
      instance.update(options);
    }
    if (!frame.history) {
      const { hidden, grid, wire } = options;
      const { revision, groups, ambiguous } = frame;
      preferences.current.set(frame.modelId, {
        hidden,
        grid,
        wire,
        identity: { revision, groups, ambiguous },
      });
    }
  }, [inspection]);
  return { options, act, frame, hover, error, canvas, surface, failed, setFailed, retry };
}
