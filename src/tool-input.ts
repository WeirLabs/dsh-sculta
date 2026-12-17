import type { z } from "zod";
import type { Scene } from "./projection.js";
import { fixed, groups, type Operation } from "./tool-schema.js";
import { revision } from "./workspace-api.js";
import type { WorkspaceError } from "./workspace-error.js";

const listHint = "Check models: sculta_list({})";
const specHint = "For default syntax only: sculta_spec({})";
type Input = Record<string, unknown> & { action?: unknown; name?: unknown; offset?: unknown };

export class ToolDiagnostic extends Error {
  constructor(
    readonly signature: string,
    message: string,
    readonly repeat = "Correct the indicated fields, not unrelated values.",
  ) {
    super(message);
  }
}

export function operationKey(kind: Operation, raw: unknown) {
  if (kind === "create" || kind === "list") return `models.${kind}`;
  if (!isGroup(kind)) return kind;
  const value = raw && typeof raw === "object" && "action" in raw ? raw.action : undefined;
  return typeof value === "string" && Object.hasOwn(groups[kind], value) ? `${kind}.${value}` : kind;
}

export function targetError(kind: Operation, input: Input, error: WorkspaceError, state: Scene) {
  const action = isGroup(kind) ? input.action : undefined;
  const tool = `sculta_${kind}${action ? `(${action})` : ""}`;
  let hint = listHint;
  const missing = error.reason === "MODEL_NOT_FOUND" || error.reason === "MODEL_REQUIRED";
  if (missing && !state.models.length && kind === "eval") {
    const first = !state.started && kind === "eval" ? " Or omit modelId for a first edit." : "";
    hint = `Empty workspace. Create a named model with sculta_create.${first} ${listHint}`;
  }
  if (kind === "inspect" && action === "spec") hint += `. ${specHint}`;
  const reason = error.reason === "MODEL_REQUIRED" ? "A modelId is required." : error.detail;
  return new ToolDiagnostic(
    error.reason,
    `SCULTA_${error.reason} ${tool}: ${reason} No change committed. ${hint}`,
    missing
      ? "Changing revision cannot select a missing modelId."
      : "Refresh the model details before retrying.",
  );
}

const corrections = new Map([
  ["name", "unique, 1-80 characters"],
  ["modelId", "existing ID"],
  ["offset", "nonnegative integer"],
  ["revision", "nonnegative integer"],
  ["expectedRevision", "nonnegative integer"],
  ["version", "exact stable 0.4.x >=0.4.6"],
  ["part", "nonempty part name, max 128"],
  ["tag", "nonempty tag, max 128"],
  ["code", "nonempty Sculta-Pipe, max 65536"],
  ["unit", "m, cm, mm, um, in or ft"],
  ["format", "supported file format"],
  ["path", "new relative file path"],
  ["allowBake", "BLEND only; unique part IDs from this selection's loss report"],
]);

function nextStep(
  kind: Operation,
  action: string | undefined,
  raw: Input,
  available?: (name: string) => boolean,
) {
  if (kind === "spec" || (kind === "inspect" && action === "spec")) return specHint;
  if (kind === "versions") return 'Check versions: sculta_versions({"action":"list"})';
  if (kind === "create" || (kind === "models" && action === "create")) {
    const safe = Object.keys(raw).every((key) => ["name", "offset", "revision"].includes(key));
    const clean = fixed.create.safeParse({ name: raw.name }).data;
    if (safe && clean && !/[/\\\p{Cf}\p{Zl}\p{Zp}]/u.test(clean.name) && available?.(clean.name))
      return `Retry: sculta_create(${JSON.stringify(clean)})`;
    return `Confirm intent and an unused name first. ${listHint}`;
  }
  if (kind === "list" && revision.safeParse(raw.offset).success)
    return `For pagination: sculta_models(${JSON.stringify({ action: "list", offset: raw.offset })})`;
  if ((kind === "eval" || kind === "tx") && Object.hasOwn(raw, "revision"))
    return `History is read-only. Check history and duplicate the intended revision before editing. ${listHint}`;
  if (kind === "eval" && !Object.hasOwn(raw, "modelId")) return specHint;
  return listHint;
}

function invalid(
  kind: Operation,
  action: string | undefined,
  problem: string,
  signature: string,
  raw: Input,
  available?: (name: string) => boolean,
) {
  const tool = `sculta_${kind}${action ? `(${action})` : ""}`;
  const status = kind === "create" || action === "create" ? "No model was created." : "Not executed.";
  const prefix = `SCULTA_INVALID_ARGUMENTS ${tool}: ${problem}. ${status}`;
  const next = nextStep(kind, action, raw, available);
  const repeat = next.startsWith("Retry: sculta_create")
    ? "Changing the name will not remove extra fields."
    : undefined;
  return new ToolDiagnostic(
    `arguments:${signature}`,
    `${prefix} ${prefix.length + next.length > 425 ? listHint : next}`,
    repeat,
  );
}

function fieldError(
  kind: Operation,
  action: string | undefined,
  raw: Input,
  error: z.ZodError,
  available?: (name: string) => boolean,
) {
  const extra = new Set<string>();
  const fixes = new Map<string, string>();
  for (const issue of error.issues) {
    if (issue.code === "unrecognized_keys") {
      for (const k of issue.keys) extra.add(/^[a-zA-Z][a-zA-Z0-9_]{0,24}$/.test(k) ? k : "<unknown>");
    } else {
      const field = String(issue.path[0]);
      const detail =
        action === "delete" && field === "name"
          ? "current name to confirm deletion"
          : (corrections.get(field) ?? "required");
      fixes.set(field, `${Object.hasOwn(raw, field) ? "fix" : "add"} ${field} (${detail})`);
    }
  }
  const keys = [...extra].sort();
  const signature =
    [...new Set(keys.map((k) => (corrections.has(k) ? k : "other")))].sort().join(",") +
    ":" +
    [...fixes.values()].sort().join(",");
  const unsafe =
    keys.some((k) => ["action", "sessionId", "modelId", "expectedRevision", "part"].includes(k)) ||
    ((kind === "tx" || kind === "eval") && extra.has("revision"));
  const parts = keys.length
    ? [
        `${unsafe || kind === "list" ? "unsupported fields:" : "remove"} ${keys.slice(0, 4).join(", ")}${keys.length > 4 ? " and other extra fields" : ""}`,
      ]
    : [];
  parts.push(...fixes.values());
  return invalid(kind, action, parts.join("; "), signature, raw, available);
}

function isGroup(kind: Operation): kind is keyof typeof groups {
  return Object.hasOwn(groups, kind);
}

// An exhaustive list, not a general rule for falsy values. Keys are legacy operations only.
const placeholders = new Map<z.ZodObject, Record<string, readonly unknown[]>>([
  [groups.models.create, { modelId: ["", "default"], offset: [0], revision: [0] }],
  [groups.models.list, { modelId: [""], name: [""], revision: [0] }],
  [groups.inspect.spec, { part: [""] }],
  [groups.versions.list, { version: ["", "latest"] }],
]);

export function prepare(kind: Operation, input: unknown, available?: (name: string) => boolean): Input {
  if (!input || typeof input !== "object" || Array.isArray(input))
    throw invalid(kind, undefined, "expected a JSON object", "object", {});
  const raw: Input = Object.fromEntries(Object.entries(input));
  let schema: z.ZodObject;
  let action: string | undefined;
  if (isGroup(kind)) {
    const rules: Record<string, z.ZodObject> = groups[kind];
    const value = raw.action;
    const rule = typeof value === "string" && Object.hasOwn(rules, value) ? rules[value] : undefined;
    if (!rule || typeof value !== "string") {
      const extra = kind === "models" ? ". Use sculta_export for files" : "";
      throw invalid(kind, undefined, `choose action ${Object.keys(rules).join(", ")}${extra}`, "action", raw);
    }
    action = value;
    schema = rule;
    delete raw.action;
  } else schema = fixed[kind];
  for (const [field, values] of Object.entries(placeholders.get(schema) ?? {})) {
    if (values.includes(raw[field])) delete raw[field];
  }
  const result = schema.safeParse(raw);
  if (!result.success) throw fieldError(kind, action, raw, result.error, available);
  if (kind === "create") return { action: "create", ...result.data };
  return action ? { action, ...result.data } : result.data;
}
