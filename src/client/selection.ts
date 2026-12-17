import type { Details, ModelView } from "../workspace-api.js";
import type { Display } from "./geometry.js";

export type Revision = Details["history"][number];
export type Selection = { readonly id: string; readonly index: number; readonly history?: Revision };
export type Feedback = {
  readonly modelId: string | undefined;
  readonly revision: number | undefined;
  readonly error?: string;
  readonly notice?: string;
  readonly running?: string;
  readonly blend?: Details["exports"][number]["blend"];
};
export function selected(models: readonly ModelView[], previous: Selection, result?: Feedback) {
  const model =
    models.find((item) => item.modelId === previous.id) ??
    models[Math.min(previous.index, models.length - 1)];
  const history = model?.modelId === previous.id ? previous.history : undefined;
  const view = history ?? model;
  const feedback =
    result?.modelId === model?.modelId && result?.revision === view?.revision ? result : undefined;
  return { model, view, history, feedback, index: model ? models.indexOf(model) : 0 };
}
export const defaults: Display = { hidden: new Set(), grid: false, wire: false };
export function retainParts(options: Display, parts: readonly string[]) {
  const hidden = new Set(parts.filter((name) => options.hidden.has(name)));
  return hidden.size === options.hidden.size ? options : { ...options, hidden };
}
export function toggle(options: Display, part: string) {
  const hidden = new Set(options.hidden);
  if (!hidden.delete(part)) hidden.add(part);
  return { ...options, hidden };
}
