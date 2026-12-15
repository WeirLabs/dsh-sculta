import { exportFormats } from "./formats.js";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;
const list = { type: "array", items: string } as const;
function object(properties: Readonly<Record<string, unknown>>, required: readonly string[] = []) {
  return { type: "object", properties, required, additionalProperties: false } as const;
}
const target = {
  modelId: { ...string, description: "Required with multiple models. Use sculta_models list." },
};
const read = { ...target, revision: { ...integer, description: "Omit for latest." } };
const change = { ...target, expectedRevision: integer };
const model = object({
  modelId: string,
  name: string,
  revision: integer,
  version: string,
  parts: list,
  error: string,
  empty: { type: "boolean" },
});
const file = object({
  modelId: string,
  revision: integer,
  part: string,
  path: string,
  format: string,
  bytes: integer,
});
export const inputs = {
  models: object(
    {
      ...read,
      action: { ...string, enum: ["list", "create", "rename", "duplicate", "delete", "history", "exports"] },
      name: { ...string, description: "New name, or current name to confirm deletion." },
      offset: { ...integer, description: "Page offset for list, history or exports (20 per page)." },
    },
    ["action"],
  ),
  eval: object(
    {
      ...change,
      code: { ...string, description: "Sculta-Pipe, max 65536 characters." },
      unit: { ...string, enum: ["m", "cm", "mm", "um", "in", "ft"] },
    },
    ["code"],
  ),
  inspect: object(
    {
      ...read,
      action: { ...string, enum: ["spec", "scene", "part", "lint"] },
      part: { ...string, description: "For part inspection only." },
    },
    ["action"],
  ),
  tx: object(
    { ...change, action: { ...string, enum: ["checkpoint", "rollback", "undo", "reset"] }, tag: string },
    ["action"],
  ),
  export: object(
    {
      ...read,
      path: { ...string, description: "New workspace-relative path with matching extension." },
      format: { ...string, enum: exportFormats },
      part: { ...string, description: "Omit to include all parts, even hidden ones." },
    },
    ["path", "format"],
  ),
  versions: object(
    {
      action: { ...string, enum: ["list", "check", "install", "update", "switch", "remove"] },
      version: string,
    },
    ["action"],
  ),
};
export const outputs = {
  geometry: object(
    {
      version: string,
      modelId: string,
      revision: integer,
      empty: { type: "boolean" },
      summary: string,
      parts: list,
    },
    ["version", "modelId", "revision", "empty", "summary", "parts"],
  ),
  models: object({
    modelId: string,
    revision: integer,
    total: integer,
    models: { type: "array", items: model },
    history: {
      type: "array",
      items: object({ revision: integer, version: string, empty: { type: "boolean" }, action: string }),
    },
    exports: { type: "array", items: file },
  }),
  export: file,
  versions: object({ baseline: string, current: string, installed: list, inUse: list, available: list }, [
    "baseline",
    "current",
    "installed",
    "inUse",
    "available",
  ]),
};
export const descriptions = {
  models:
    "Manage independent 3D models in this session. Create a separate model for a new work, reuse its modelId for all its parts. Duplicate requires a revision. Delete requires name, revision and approval.",
  eval: "Build or edit a 3D model with strict Sculta-Pipe. Use sculta_inspect spec for syntax. Successful edits update the sidebar preview.",
  inspect: "Query Sculta syntax, scene, part or lint for the specified model and revision without editing.",
  tx: "Checkpoint, roll back, undo or reset one model. Reset clears its current parts and releases its engine.",
  export:
    "Save the selected model revision or a part without overwriting. SVG and PNG are images. Static FBX needs configured local Blender and approval.",
  versions:
    "List or check Sculta engines, or request a change with separate approval. Switching affects new models only.",
};
export const operations = ["eval", "inspect", "tx", "export", "versions", "models"] as const;
export type Operation = (typeof operations)[number];
