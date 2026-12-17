import { unreachable } from "../error.js";
import { type Step, type Unit, unit } from "../input.js";
import { opaqueNumbers } from "./arithmetic.js";
import { Evaluator } from "./evaluate.js";
import type { Call, Value } from "./index.js";
import { instances } from "./instances.js";
import { Budget, fail, isCall, type Site } from "./limits.js";
import { type Expr, parse } from "./parser.js";

// Only these tables are persistent. Macro definitions, lists, strings and
// underscore bindings belong to one evaluation. Nodes themselves never change.
class Scene {
  readonly parts: Map<string, Call>;
  readonly scalars: Map<string, number | Call>;
  readonly sets: Map<string, ReadonlyMap<string, Call>>;
  unit: Unit;

  constructor(source?: Scene) {
    this.parts = new Map(source?.parts);
    this.scalars = new Map(source?.scalars);
    this.sets = new Map(source?.sets);
    this.unit = source?.unit ?? "m";
  }

  changed(other: Scene) {
    if (this.unit !== other.unit || this.scalars.size !== other.scalars.size) return true;
    for (const [key, value] of this.scalars) if (other.scalars.get(key) !== value) return true;
    return false;
  }
}

class History {
  private current = new Scene();
  private readonly undo: Scene[] = [];
  private readonly checkpoints = new Map<string, Scene>();
  private latest = "default";
  private readonly budget = new Budget();

  private copy(scene: Scene, site: Site) {
    this.budget.spend(site, scene.parts.size + scene.scalars.size + scene.sets.size);
    return new Scene(scene);
  }

  private save(tag = "default") {
    this.latest = tag;
    this.checkpoints.set(tag, this.current);
  }

  private restore(site: Site, tag = this.latest) {
    return this.checkpoints.get(tag) ?? fail(site, "missing checkpoint", "REPLAY");
  }

  apply(step: Step, number: number) {
    const site = { step: number, line: 1 };
    switch (step.kind) {
      case "eval":
        return this.evaluate(step, site);
      case "tx":
        switch (step.action) {
          case "reset":
            this.undo.length = 0;
            this.checkpoints.clear();
            this.current = new Scene();
            return;
          case "checkpoint":
            return this.save(step.tag);
          case "rollback":
            this.undo.push(this.current);
            this.current = this.restore(site, step.tag);
            return;
          case "undo":
            this.current = this.undo.pop() ?? fail(site, "empty undo stack", "REPLAY");
            return;
          default:
            return unreachable(step.action);
        }
      default:
        return unreachable(step);
    }
  }

  private evaluate(input: Extract<Step, { kind: "eval" }>, site: Site) {
    const before = this.current;
    this.current = this.copy(before, site);
    if (input.unit) this.current.unit = input.unit;
    const evaluator = new Evaluator(
      this.budget,
      (name) => this.current.scalars.get(name) ?? this.current.parts.get(name),
    );
    let edited = false;
    let undos = 0;
    let baseline = before;
    for (const statement of parse(input.code, site.step, this.budget)) {
      switch (statement.kind) {
        case "define":
          evaluator.macros.set(statement.name, statement.macro);
          break;
        case "evaluate": {
          const { name, expr } = statement;
          const value = evaluator.value(expr);
          if (isCall(value)) {
            const [first] = value.args;
            const { name: named, tag: label, unit: units } = value.kwargs;
            const key = first ?? label ?? named;
            const tag = typeof key === "string" ? key : undefined;
            switch (value.op) {
              case "units":
              case "unit": {
                const parsed = unit.safeParse(first ?? units ?? named);
                if (!parsed.success) fail(value, "invalid unit");
                this.current.unit = parsed.data;
                continue;
              }
              case "checkpoint":
                this.save(tag);
                this.current = this.copy(this.current, value);
                continue;
              case "rollback":
                this.current = this.copy(this.restore(value, tag), value);
                evaluator.locals.clear();
                edited = true;
                continue;
              case "undo": {
                undos++;
                const previous = this.undo.at(-undos) ?? fail(value, "empty undo stack", "REPLAY");
                baseline = previous;
                this.current = this.copy(previous, value);
                evaluator.locals.clear();
                continue;
              }
              case "remove":
              case "del": {
                if (!tag) fail(value, "unknown deletion", "REPLAY");
                const part = this.current.parts.delete(tag);
                const set = this.current.sets.delete(tag);
                if (!part && !set) fail(value, "unknown deletion", "REPLAY");
                edited = true;
                continue;
              }
              case "instance":
              case "inst": {
                const source = prototypeName(expr);
                const set = instances(value, source, this.budget);
                this.current.sets.set(set.name, set.copies);
                edited = true;
                continue;
              }
              case "group":
              case "pivot":
                // Standalone metadata is read from the official GLB node tree.
                if (!isCall(first)) {
                  edited = true;
                  continue;
                }
            }
          }
          edited = this.bind(evaluator, name, value) || edited;
          break;
        }
        default:
          unreachable(statement);
      }
    }
    // A rollback is an edit, not a branch truncation. A pure inline undo,
    // unlike undo followed by edits, consumes the earlier eval snapshots.
    if (edited || this.current.changed(baseline)) this.undo.push(before);
    else this.undo.length -= undos;
  }

  private bind(evaluator: Evaluator, name: string | undefined, value: Value) {
    const scalar = typeof value === "number" || (isCall(value) && opaqueNumbers.has(value.op));
    const mesh = isCall(value) && !scalar && !["between", "bezier", "nurbs", "bspline"].includes(value.op);
    const key = name ?? (mesh ? "result" : undefined);
    if (!key) return false;
    if (key.startsWith("_") || (!mesh && !scalar)) {
      evaluator.locals.set(key, value);
      return false;
    }
    evaluator.locals.delete(key);
    if (mesh) {
      if (!name && this.current.parts.size) fail(value, "unassigned operation", "REPLAY");
      this.current.parts.set(key, value);
      this.current.scalars.delete(key);
      return true;
    }
    if (scalar) this.current.scalars.set(key, value);
    return false;
  }

  result() {
    const parts = new Map(this.current.parts);
    for (const copies of this.current.sets.values()) {
      for (const [name, copy] of copies) {
        if (parts.has(name)) fail(copy, "ambiguous instance name", "REPLAY");
        parts.set(name, copy);
      }
    }
    for (const call of parts.values()) this.budget.output(call, call);
    return { parts, unit: this.current.unit };
  }
}

function prototypeName(expr: Expr) {
  if (!("args" in expr)) return undefined;
  const first = expr.kwargs.get("proto") ?? expr.args[0];
  return first && "name" in first ? first.name : undefined;
}

export function evaluateHistory(steps: readonly Step[]) {
  const history = new History();
  for (const [index, step] of steps.entries()) history.apply(step, index + 1);
  return history.result();
}
