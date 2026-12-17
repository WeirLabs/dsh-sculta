import type { Step } from "../input.js";
import { evaluateHistory } from "./history.js";

export type Value = number | string | boolean | readonly Value[] | Call;

export type Call = {
  readonly op: string;
  readonly args: readonly Value[];
  readonly kwargs: Readonly<Record<string, Value>>;
  readonly step: number;
  readonly line: number;
};

export function interpret(steps: readonly Step[]): ReadonlyMap<string, Call> {
  return evaluateHistory(steps).parts;
}
