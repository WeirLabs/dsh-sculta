import type { PartStats } from "../preview.js";
import type { Display, Model } from "./geometry.js";
import { retainParts, toggle } from "./selection.js";

export type Frame = {
  readonly unit: Model["unit"];
  readonly names: ReadonlyMap<string, string>;
  readonly groups: ReadonlySet<string>;
  readonly ancestors: ReadonlyMap<string, readonly string[]>;
  readonly ambiguous: ReadonlySet<string>;
  readonly modelId: string;
  readonly history: boolean;
  readonly revision: number;
  readonly statistics: ReadonlyMap<string, PartStats>;
};
export type Intent =
  | { readonly kind: "select" | "toggle" | "focus"; readonly name: string }
  | { readonly kind: "wire" | "grid" | "clear" | "isolate" | "restore" };

export type Preferences = Pick<Display, "wire" | "grid" | "hidden">;
export type SavedView = Preferences & {
  readonly identity?: Pick<Frame, "revision" | "groups" | "ambiguous">;
};
type View = Preferences &
  (
    | { readonly active: string; readonly isolated: boolean }
    | { readonly active: undefined; readonly isolated: false }
  );
export type Inspection = { readonly frame: Frame; readonly options: View };

type Target = Pick<Frame, "modelId" | "history" | "revision">;
export type Candidate = {
  readonly request: Target;
  readonly frame: Frame;
  readonly saved: SavedView;
};

// Request identity includes retries. An interrupted render can replay an old
// state update even after its pending scene has been released.
export function forRequest(displayed: Inspection | undefined, request: Target, candidate?: Candidate) {
  return candidate?.request === request ? arrive(displayed, candidate.frame, candidate.saved) : displayed;
}

export function isHidden(frame: Frame, options: Preferences, key: string) {
  return options.hidden.has(key) || (frame.ancestors.get(key)?.some((id) => options.hidden.has(id)) ?? false);
}

// Only a successful replacement of the same live view can carry a selection forward.
export function arrive(previous: Inspection | undefined, frame: Frame, saved: SavedView): Inspection {
  const sameView =
    previous?.frame.modelId === frame.modelId &&
    previous.frame.history === frame.history &&
    (!frame.history || frame.revision === previous.frame.revision);
  // Original names are stable only for unambiguous objects of the same kind.
  const before = sameView ? previous.frame : saved.identity;
  const keys = [...frame.names.keys()].filter(
    (key) =>
      !before ||
      before.revision === frame.revision ||
      (before.groups.has(key) === frame.groups.has(key) &&
        !before.ambiguous.has(key) &&
        !frame.ambiguous.has(key)),
  );
  const { hidden, wire, grid } = retainParts(sameView ? previous.options : saved, keys);
  const preferences = { hidden, wire, grid };
  const active = previous?.options.active;
  const keep =
    sameView &&
    active &&
    frame.names.has(active) &&
    !frame.groups.has(active) &&
    !frame.ambiguous.has(active) &&
    !previous.frame.ambiguous.has(active) &&
    !isHidden(frame, preferences, active);
  return { frame, options: { ...preferences, active: keep ? active : undefined, isolated: false } };
}

export function inspectPart({ frame, options }: Inspection, action: Intent): View {
  const { active, isolated } = options;
  switch (action.kind) {
    case "select":
      if (
        !frame.names.has(action.name) ||
        frame.groups.has(action.name) ||
        isHidden(frame, options, action.name)
      )
        return options;
      return { ...options, active: action.name };
    case "focus": {
      if (!frame.names.has(action.name)) return options;
      const hidden = new Set(options.hidden);
      hidden.delete(action.name);
      for (const id of frame.ancestors.get(action.name) ?? []) hidden.delete(id);
      if (frame.groups.has(action.name)) return { ...options, hidden, active: undefined, isolated: false };
      return { ...options, hidden, active: action.name };
    }
    case "toggle": {
      const next = toggle(options, action.name);
      return {
        ...next,
        active: active && isHidden(frame, next, active) ? undefined : active,
        isolated: false,
      };
    }
    case "clear":
      return { ...options, active: undefined, isolated: false };
    case "restore":
      return { ...options, hidden: new Set(), isolated: false };
    case "isolate":
      return active ? { ...options, active, isolated: !isolated } : options;
    case "wire":
      return { ...options, wire: !options.wire };
    case "grid":
      return { ...options, grid: !options.grid };
    default:
      return action satisfies never;
  }
}
