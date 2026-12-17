import { z } from "zod";
import { type Command, commandName, evaluate } from "./engine/protocol.js";
import type { VersionRequest } from "./versions/index.js";
import { compatible } from "./versions/registry.js";
import { type Action, exportFields, modelId, name, revision } from "./workspace-api.js";

const string = { type: "string" } as const;
const integer = { type: "integer" } as const;
const list = { type: "array", items: string } as const;
function object(properties: Readonly<Record<string, unknown>>, required: readonly string[] = []) {
  return { type: "object", properties, required, additionalProperties: false } as const;
}
const page = { modelId: modelId.optional(), offset: revision.optional() };
const read = { modelId: modelId.optional(), revision: revision.optional() };
const change = { modelId: modelId.optional(), expectedRevision: revision.optional() };
const tagged = { tag: commandName.optional(), ...change };
const exact = { version: compatible };
const optional = { version: compatible.optional() };
type Rules<T extends string> = Record<T, z.ZodObject>;
export const queries = z.enum(["list", "history", "exports"]);
export const groups = {
  models: {
    list: z.strictObject(page),
    create: z.strictObject({ name }),
    rename: z.strictObject({ modelId, name }),
    duplicate: z.strictObject({ modelId, name, revision }),
    delete: z.strictObject({ modelId, name, revision }),
    history: z.strictObject(page),
    exports: z.strictObject(page),
  } satisfies Rules<Exclude<Action["action"], "export"> | z.infer<typeof queries>>,
  inspect: {
    spec: z.strictObject(read),
    scene: z.strictObject(read),
    part: z.strictObject({ part: commandName, ...read }),
    lint: z.strictObject(read),
  } satisfies Rules<Extract<Command, { kind: "inspect" }>["action"]>,
  tx: {
    checkpoint: z.strictObject(tagged),
    rollback: z.strictObject(tagged),
    undo: z.strictObject(change),
    reset: z.strictObject(change),
  } satisfies Rules<Extract<Command, { kind: "tx" }>["action"]>,
  versions: {
    list: z.strictObject(optional),
    check: z.strictObject(optional),
    install: z.strictObject(exact),
    update: z.strictObject(optional),
    switch: z.strictObject(exact),
    remove: z.strictObject(exact),
  } satisfies Rules<VersionRequest["action"]>,
};
export const fixed = {
  spec: z.strictObject({}),
  list: z.strictObject({}),
  create: z.strictObject({ name }),
  eval: z.strictObject({ code: evaluate.shape.code, unit: evaluate.shape.unit, ...change }),
  export: z
    .strictObject({ ...exportFields, part: commandName.optional(), ...read })
    .refine((e) => e.allowBake === undefined || e.format === "blend", { path: ["allowBake"] }),
};

// The provider may discard root unions. Project the per-action rules as short signatures.
const fields: Record<string, object> = {
  modelId: {
    ...string,
    description: "Existing ID; required for multiple models when targeting one.",
  },
  revision: { ...integer, description: "0 means initial; omit for latest when optional." },
  expectedRevision: { ...integer, description: "Optional edit precondition; 0 is enforced." },
  offset: { ...integer, description: "Nonnegative offset, 20 per page." },
  name: { ...string, description: "Unique name (1-80 chars), or current name to confirm deletion." },
  part: {
    ...string,
    description: "Nonempty part name. Omit on export for all parts, including hidden ones.",
  },
  tag: { ...string, description: "Nonempty checkpoint name." },
  code: { ...string, description: "Sculta-Pipe, max 65536 characters." },
  unit: { ...string, enum: evaluate.shape.unit.unwrap().options },
  format: { ...string, enum: exportFields.format.options },
  allowBake: {
    ...list,
    minItems: 1,
    maxItems: 256,
    uniqueItems: true,
    description:
      "BLEND only: exact part IDs from a reviewed loss report. Omit for strict editable export. Never grants permission.",
  },
  path: { ...string, description: "New workspace-relative path with matching extension." },
  version: { ...string, description: "Exact stable 0.4.x (>=0.4.6); omit for list/check or latest update." },
};
function project(rules: Record<string, z.ZodObject>, multi: boolean) {
  const properties: Record<string, object> & { action?: object } = {};
  const required: string[] = multi ? ["action"] : [];
  const signatures = Object.entries(rules).map(([action, rule]) => {
    const args = Object.entries(rule.shape).map(([key, field]) => {
      const attr = fields[key];
      if (!attr) throw new Error(`Missing tool field ${key}`);
      properties[key] = attr;
      const optional = field instanceof z.ZodOptional;
      if (!multi && !optional) required.push(key);
      return key + (optional ? "?" : "");
    });
    return `${action}(${args.join(",")})`;
  });
  if (multi)
    properties.action = {
      ...string,
      enum: Object.keys(rules),
      description: `Only pass listed fields; ? = optional. ${signatures.join(" ")}`,
    };
  return object(properties, required);
}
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
  blend: object({
    schemaVersion: integer,
    fingerprint: string,
    engineVersion: string,
    unit: string,
    blenderVersion: string,
    allBaked: { type: "boolean" },
    parts: {
      type: "array",
      items: object({
        id: string,
        name: string,
        operations: list,
        state: string,
        loss: object({ step: integer, line: integer, op: string, reason: string }),
      }),
    },
  }),
});
export const inputs = {
  spec: project({ spec: fixed.spec }, false),
  list: project({ list: fixed.list }, false),
  create: project({ create: fixed.create }, false),
  models: project(groups.models, true),
  inspect: project(groups.inspect, true),
  tx: project(groups.tx, true),
  versions: project(groups.versions, true),
  eval: project({ eval: fixed.eval }, false),
  export: project({ export: fixed.export }, false),
} satisfies Record<keyof typeof groups | keyof typeof fixed, unknown>;
export const outputs = {
  spec: object({ version: string, summary: string }, ["version", "summary"]),
  list: object({ total: integer, models: { type: "array", items: model } }, ["total", "models"]),
  create: object({ modelId: string, revision: integer }, ["modelId", "revision"]),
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
  spec: "Read default Sculta-Pipe syntax. No model needed.",
  list: "List the first 20 session models and IDs. Continue with sculta_models list, offset 20.",
  create: "Create a separate empty model. Reuse its returned modelId for all its parts.",
  models:
    "Manage session models, history and exports. Delete requires approval. For a new work prefer sculta_create.",
  eval: "Build with strict Sculta-Pipe (see sculta_spec). Omit modelId in a new workspace or use the ID from sculta_create.",
  inspect: "Read syntax or geometry for a model and revision. For default syntax use sculta_spec.",
  tx: "Checkpoint, roll back, undo or reset one model. Reset clears its current parts and releases its engine.",
  export:
    "Save a model revision or part without overwriting. SVG and PNG are images. Static FBX and editable BLEND require configured Blender and approval. Review losses before requesting baking.",
  versions:
    "List or check Sculta engines, or request a change with separate approval. Switching affects new models only.",
};
export const operations = [
  "spec",
  "list",
  "create",
  "eval",
  "inspect",
  "tx",
  "export",
  "versions",
  "models",
] as const;
export type Operation = (typeof operations)[number];
