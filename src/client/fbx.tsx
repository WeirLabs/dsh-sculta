import * as React from "react";
import type { Action, FbxRequest, FbxReview } from "../workspace-api.js";
import type { Copy, Result } from "./remote.js";

type Review = (request: FbxRequest, signal: AbortSignal) => Promise<Result<FbxReview>>;
export const FbxReviewContext = React.createContext<Review | undefined>(undefined);
type Run = (input: Action) => void;

export async function prepareFbx(target: FbxRequest, review: Review, signal: AbortSignal) {
  if (signal.aborted || "allowBake" in target) return;
  const request = Object.freeze({ ...target });
  const result = await review(request, signal);
  if (signal.aborted) return;
  if (!result.ok) throw result.error;
  const { ticket } = result.value;
  if (!ticket) return;
  let consumed = false;
  return {
    request,
    confirm(run: Run) {
      if (signal.aborted || consumed) return;
      consumed = true;
      run({ action: "export", ...request, ticket });
    },
  };
}

export function useFbx(target: FbxRequest | undefined, review: Review | undefined, t: Copy) {
  const key = JSON.stringify(target);
  const [plan, setPlan] = React.useState<Awaited<ReturnType<typeof prepareFbx>>>();
  const [error, fail] = React.useState<string>();
  const [busy, wait] = React.useState(false);
  const job = React.useRef<AbortController | null>(null);
  React.useLayoutEffect(() => {
    setPlan(undefined);
    fail(undefined);
    wait(false);
    if (!key) return;
    return () => {
      job.current?.abort();
      job.current = null;
    };
  }, [key]);
  const reset = () => {
    job.current?.abort();
    job.current = null;
    setPlan(undefined);
    wait(false);
  };
  const start = async () => {
    if (job.current || !target || !review) return;
    job.current = new AbortController();
    const { signal } = job.current;
    fail(undefined);
    wait(true);
    try {
      const next = await prepareFbx(target, review, signal);
      if (signal.aborted) return;
      if (next) {
        setPlan(next);
        wait(false);
      } else {
        reset();
        fail(t("denied"));
      }
    } catch (reason) {
      if (signal.aborted) return;
      reset();
      fail(reason instanceof Error ? reason.message : String(reason));
    }
  };
  return { plan: key ? plan : undefined, busy, error, start, reset };
}
