import * as React from "react";
import type { Action, BlendRequest, BlendReview } from "../workspace-api.js";
import { BlendParts } from "./blend-parts.js";
import type { Copy, Result } from "./remote.js";

export type Review = (request: BlendRequest, signal: AbortSignal) => Promise<Result<BlendReview>>;
type Id = BlendReview["analysis"]["parts"][number]["id"];
type Props = {
  readonly target: Omit<BlendRequest, "allowBake">;
  readonly review: Review;
  readonly run: (input: Action) => void;
  readonly clearFeedback: () => void;
  readonly t: Copy;
  readonly valid: boolean;
};

// Keep the ticket private to a single confirmation of the exact reviewed request.
export async function analyze(request: BlendRequest, review: Review, signal: AbortSignal) {
  const result = await review(request, signal);
  if (signal.aborted) return;
  if (!result.ok) throw result.error;
  const { analysis, blenderVersion, ticket } = result.value;
  const losses = analysis.parts.filter((p) => p.state === "needsBake").map((p) => p.id);
  const selection = new Set(request.allowBake);
  const complete = selection.size === losses.length && losses.every((id) => selection.has(id));
  let consumed = false;
  const confirm =
    ticket && complete
      ? (run: Props["run"]) => {
          if (signal.aborted || consumed) return;
          consumed = true;
          run({ action: "export", ...request, ticket });
        }
      : undefined;
  return { analysis, blenderVersion, losses, confirm };
}

export function BlendPanel({ target, t, valid, review, run, clearFeedback }: Props) {
  const [plan, setPlan] = React.useState<Awaited<ReturnType<typeof analyze>>>();
  const [selected, choose] = React.useState<readonly Id[]>([]);
  const [error, fail] = React.useState<string>();
  const [busy, wait] = React.useState(false);
  const job = React.useRef<AbortController | null>(null);
  const heading = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => () => job.current?.abort(), []);
  React.useLayoutEffect(() => {
    if (plan || error || busy) heading.current?.focus();
  }, [plan, error, busy]);
  const reset = () => {
    job.current?.abort();
    job.current = null;
    setPlan(undefined);
    choose([]);
    fail(undefined);
    wait(false);
  };
  const start = async (request: BlendRequest) => {
    reset();
    clearFeedback();
    job.current = new AbortController();
    const { signal } = job.current;
    wait(true);
    try {
      const next = await analyze(request, review, signal);
      if (next && !signal.aborted) setPlan(next);
    } catch (reason) {
      if (!signal.aborted) fail(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (!signal.aborted) wait(false);
    }
  };
  if (busy)
    return (
      <div ref={heading} tabIndex={-1} role="status">
        {t("analyzing")}
        <progress aria-label={t("analyzing")} />
      </div>
    );
  if (!plan)
    return (
      <>
        {error !== undefined && (
          <div ref={heading} tabIndex={-1} role="alert">
            {error}
          </div>
        )}
        <div className="sculta-note">{t("analyzeHint")}</div>
        <button type="button" className="sculta-accent" disabled={!valid} onClick={() => void start(target)}>
          {t("analyze")}
        </button>
      </>
    );
  const { analysis, blenderVersion, losses, confirm } = plan;
  return (
    <>
      <div ref={heading} tabIndex={-1} role="status">
        <strong>{t(confirm ? "reviewTitle" : "analysisTitle")}</strong> · {analysis.unit} · Sculta{" "}
        {analysis.engineVersion} · Blender {blenderVersion}
      </div>
      {losses.length === analysis.parts.length && <strong className="sculta-danger">{t("allBaked")}</strong>}
      {losses.length > 0 && <div>{t(confirm ? "bakeConfirmed" : "bakeHint")}</div>}
      <BlendParts
        t={t}
        parts={analysis.parts}
        select={
          confirm
            ? undefined
            : (id) => ({
                checked: selected.includes(id),
                onChange: () =>
                  choose((prev) => (prev.includes(id) ? prev.filter((i) => i !== id) : [...prev, id])),
              })
        }
      />
      {confirm && (
        <div>
          <strong>{t("runBlender")}</strong>
          <div>
            r{target.revision} · <bdi>{target.part ?? t("whole")}</bdi>
          </div>
          <bdi className="sculta-target">{target.path}</bdi>
        </div>
      )}
      <div className="sculta-row">
        <button type="button" onClick={reset}>
          {t("discard")}
        </button>
        {confirm ? (
          <button
            type="button"
            className="sculta-accent"
            onClick={() => {
              confirm(run);
              reset();
            }}
          >
            {t("save")}
          </button>
        ) : losses.length ? (
          <button
            type="button"
            className="sculta-accent"
            disabled={selected.length !== losses.length}
            onClick={() => void start({ ...target, allowBake: selected })}
          >
            {t("reviewSelection")} · {selected.length}/{losses.length}
          </button>
        ) : (
          <button type="button" onClick={() => void start(target)}>
            {t("analyze")}
          </button>
        )}
      </div>
    </>
  );
}
