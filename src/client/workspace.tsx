import * as React from "react";
import type { Action, WorkspaceView } from "../workspace-api.js";
import { BlendReceipt } from "./blend-parts.js";
import { Records } from "./details.js";
import { Lifecycle, type Prompt } from "./lifecycle.js";
import { Preview } from "./preview.js";
import type { ClientProps, SessionId } from "./remote.js";
import { type Feedback, type Selection, selected } from "./selection.js";
import { Cube } from "./style.js";
import { Tabs } from "./tabs.js";

type Props = ClientProps & {
  readonly sessionId: SessionId;
  readonly workspace: WorkspaceView;
  readonly writable: boolean;
  readonly canReview: boolean;
};
export function Workspace({ t, api, sessionId, workspace, writable, canReview }: Props) {
  const { models } = workspace;
  const [selection, select] = React.useState<Selection>({ id: "", index: 0 });
  const [result, report] = React.useState<Feedback>();
  const { model, view, history, index, feedback } = selected(models, selection, result);
  const [dialog, show] = React.useState<Prompt>();
  const { error, notice } = feedback ?? {};
  const [form, renew] = React.useReducer((n) => n + 1, 0);
  const running = result?.running;
  const job = React.useRef<AbortController | null>(null);
  React.useLayoutEffect(() => () => job.current?.abort(), []);
  React.useLayoutEffect(() => {
    if ((model?.modelId ?? "") !== selection.id || index !== selection.index) {
      select({ id: model?.modelId ?? "", index, ...(history ? { history } : {}) });
      if (dialog?.model && model?.modelId !== dialog.model.modelId) show(undefined);
    }
    if (dialog?.action === "export" && dialog.revision !== view?.revision) show(undefined);
  }, [model, index, history, selection, dialog, view?.revision]);
  const open = (action: Prompt["action"]) => {
    report(undefined);
    renew();
    show({ action, model, revision: view?.revision ?? 0 });
  };
  const run = async (input: Action) => {
    if (job.current || !writable) return;
    const controller = new AbortController();
    const { signal } = controller;
    job.current = controller;
    const target = {
      modelId: "modelId" in input ? input.modelId : model?.modelId,
      revision: "revision" in input ? input.revision : view?.revision,
    };
    report({ ...target, running: `${t(input.action)} · ${"path" in input ? input.path : input.name}` });
    try {
      const result = await api.act(sessionId, input, signal);
      if (signal.aborted) return;
      if (!result.ok) throw result.error;
      show(undefined);
      const file = result.value.file;
      report(
        file
          ? {
              ...target,
              notice: `${t("done")} · r${file.revision} · ${file.path} · ${file.bytes.toLocaleString()} B`,
              blend: file.blend,
            }
          : undefined,
      );
    } catch (reason) {
      if (!signal.aborted)
        report({ ...target, error: reason instanceof Error ? reason.message : String(reason) });
    } finally {
      if (!signal.aborted) job.current = null;
    }
  };
  const switchTab = (id: string) => {
    show(undefined);
    select({ id, index: models.findIndex((m) => m.modelId === id) });
  };
  return (
    <>
      <Tabs
        models={models}
        current={model}
        t={t}
        writable={writable && !running}
        select={switchTab}
        create={() => open("create")}
      />
      {workspace.error && <div role="alert">{workspace.error}</div>}
      {model && view && (
        <>
          <div className="sculta-row">
            <strong className="sculta-name" title={model.name}>
              {model.name}
            </strong>
            {writable && (
              <>
                <button type="button" disabled={!!running} onClick={() => open("manage")}>
                  {t("manage")}
                </button>
                <button
                  type="button"
                  className="sculta-accent"
                  disabled={!!running || view.empty}
                  onClick={() => open("export")}
                >
                  {t("export")}
                </button>
              </>
            )}
          </div>
          <div className="sculta-row" role="status">
            <span className="sculta-tag">
              {t("revision")} {view.revision}
            </span>
            {view.version && `Sculta ${view.version}`}
            {model.busy && t("busy")}
          </div>
          {history && (
            <div className="sculta-row">
              <strong>{t("readonly")}</strong>
              <button type="button" onClick={() => switchTab(model.modelId)}>
                {t("back")} · r{model.revision}
              </button>
              {writable && (
                <button type="button" disabled={!!running} onClick={() => open("duplicate")}>
                  {t("duplicate")}
                </button>
              )}
            </div>
          )}
          {model.busy && <progress aria-label={t("busy")} />}
          {model.error && <div role="alert">{model.error}</div>}
        </>
      )}
      {dialog && writable && (
        <Lifecycle
          key={form}
          canReview={canReview}
          clearFeedback={() => report(undefined)}
          dialog={dialog}
          t={t}
          api={api}
          sessionId={sessionId}
          running={!!running}
          open={open}
          cancel={() => {
            show(undefined);
            report(undefined);
          }}
          run={run}
        />
      )}
      {feedback?.running && (
        <div role="status">
          {running}
          <progress aria-label={running} />
        </div>
      )}
      {error !== undefined && (
        <div role="alert">
          {t("failure")}: {error}
        </div>
      )}
      {notice && (
        <div role="status">
          {notice}
          <button type="button" aria-label={t("close")} onClick={() => report(undefined)}>
            ×
          </button>
        </div>
      )}
      {feedback?.blend && <BlendReceipt report={feedback.blend} t={t} />}
      {model && view ? (
        <>
          <Preview
            api={api}
            t={t}
            sessionId={sessionId}
            modelId={model.modelId}
            ids={models.map((m) => m.modelId)}
            revision={view.revision}
            history={!!history}
            empty={view.empty}
          />
          <Records
            key={model.modelId}
            api={api}
            t={t}
            sessionId={sessionId}
            modelId={model.modelId}
            revision={view.revision}
            latest={model.revision}
            serial={workspace.serial}
            browse={(entry) => {
              show(undefined);
              select({
                id: model.modelId,
                index,
                ...(entry.revision === model.revision ? {} : { history: entry }),
              });
            }}
          />
        </>
      ) : (
        <div className="sculta-center">
          <Cube />
          <strong>{t("noModels")}</strong>
          {t("start")}
        </div>
      )}
    </>
  );
}
