import * as React from "react";
import { type Action, type ModelView, name as modelName } from "../workspace-api.js";
import { Page } from "./details.js";
import { ExportForm } from "./export.js";
import type { ClientProps, SessionId } from "./remote.js";
export type Prompt = {
  readonly action: Action["action"] | "manage";
  readonly model: ModelView | undefined;
  readonly revision: number;
};
type Props = ClientProps & {
  readonly sessionId: SessionId;
  readonly running: boolean;
  readonly dialog: Prompt;
  readonly canReview: boolean;
  readonly clearFeedback: () => void;
  readonly open: (action: Prompt["action"]) => void;
  readonly cancel: () => void;
  readonly run: (input: Action) => Promise<void>;
};
export function Lifecycle({
  t,
  api,
  sessionId,
  running,
  dialog,
  open,
  cancel,
  run,
  canReview,
  clearFeedback,
}: Props) {
  const [name, edit] = React.useState(dialog.action === "rename" ? (dialog.model?.name ?? "") : "");
  const input = React.useRef<HTMLInputElement>(null);
  React.useLayoutEffect(() => {
    input.current?.select();
  }, []);
  const target = dialog?.model;
  const action = dialog?.action;
  const valid = modelName.safeParse(name).success;
  return (
    <fieldset
      disabled={!!running}
      className="sculta-form"
      onKeyDown={(e) => {
        if (e.key === "Escape" && !running) {
          cancel();
        }
      }}
    >
      <div className="sculta-row">
        <strong className="sculta-grow">{t(dialog.action)}</strong>
        <button type="button" onClick={cancel}>
          {t("cancel")}
        </button>
      </div>
      {target && action !== "create" && (
        <div>
          {target.name} · r{action === "delete" ? target.revision : dialog.revision}
        </div>
      )}
      {action === "manage" && (
        <div className="sculta-row">
          {(["rename", "duplicate", "delete"] as const).map((item) => (
            <button
              type="button"
              key={item}
              className={item === "delete" ? "sculta-danger" : ""}
              onClick={() => open(item)}
            >
              {t(item)}
            </button>
          ))}
        </div>
      )}
      {action === "delete" && target && (
        <>
          <code>{target.modelId}</code>
          <div>{t("deleteHint")}</div>
          <button
            type="button"
            className="sculta-danger"
            onClick={() =>
              void run({ action, modelId: target.modelId, name: target.name, revision: target.revision })
            }
          >
            {t("confirmDelete")}
          </button>
        </>
      )}
      {action === "export" && target && (
        <Page
          api={api}
          t={t}
          sessionId={sessionId}
          modelId={target.modelId}
          revision={dialog.revision}
          offset={0}
          serial={0}
        >
          {(data) => (
            <ExportForm
              t={t}
              modelId={target.modelId}
              revision={dialog.revision}
              data={data}
              run={run}
              review={
                canReview ? (request, signal) => api.blendReview(sessionId, request, signal) : undefined
              }
              clearFeedback={clearFeedback}
            />
          )}
        </Page>
      )}
      {(action === "rename" || action === "duplicate" || action === "create") && (
        <form
          className="sculta-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (!valid) return;
            if (action === "create") void run({ action, name });
            else if (target)
              void run(
                action === "rename"
                  ? { action, name, modelId: target.modelId }
                  : { action, name, modelId: target.modelId, revision: dialog.revision },
              );
          }}
        >
          <input
            ref={input}
            maxLength={80}
            value={name}
            onChange={(e) => edit(e.target.value)}
            aria-label={t("name")}
            placeholder={t("name")}
          />
          <button type="submit" className="sculta-accent" disabled={!valid}>
            {t("confirm")}
          </button>
        </form>
      )}
    </fieldset>
  );
}
