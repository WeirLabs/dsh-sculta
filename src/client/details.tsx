import * as React from "react";
import type { Details } from "../workspace-api.js";
import { BlendReceipt } from "./blend-parts.js";
import type { ClientProps, Copy, SessionId } from "./remote.js";
import type { Revision } from "./selection.js";

export type Target = ClientProps & {
  readonly sessionId: SessionId;
  readonly modelId: string;
  readonly revision: number;
};
type Props = Target & {
  readonly offset: number;
  readonly serial: number;
  readonly children: (details: Details) => React.ReactNode;
};
export function Page({ api, t, sessionId, modelId, revision, offset, serial, children }: Props) {
  const [attempt, retry] = React.useReducer((n) => n + 1, 0);
  const [data, set] = React.useState<Details>();
  const [error, fail] = React.useState<string>();
  const query = React.useMemo(
    () => ({ sessionId, modelId, revision, offset, attempt, serial }),
    [sessionId, modelId, revision, offset, attempt, serial],
  );
  React.useLayoutEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    fail(undefined);
    set(undefined);
    const read = async () => {
      try {
        const result = await api.details(
          query.sessionId,
          query.modelId,
          query.revision,
          query.offset,
          signal,
        );
        if (signal.aborted) return;
        if (!result.ok) throw result.error;
        set(result.value);
      } catch (reason) {
        if (!signal.aborted) fail(reason instanceof Error ? reason.message : String(reason));
      }
    };
    void read();
    return () => controller.abort();
  }, [api, query]);
  if (error !== undefined)
    return (
      <div role="alert">
        {error}
        <button type="button" onClick={retry}>
          {t("retry")}
        </button>
      </div>
    );
  return data ? children(data) : <progress aria-label={t("loading")} />;
}

type RecordsProps = Target & {
  readonly latest: number;
  readonly serial: number;
  readonly browse: (entry: Revision) => void;
};
export function Records({ latest, serial, browse, ...target }: RecordsProps) {
  const { t, revision } = target;
  const [list, show] = React.useState<"history" | "exports">();
  const [offset, page] = React.useState(0);
  return (
    <>
      <div className="sculta-row sculta-records">
        {(["history", "exports"] as const).map((item) => (
          <button
            key={item}
            type="button"
            aria-expanded={list === item}
            onClick={() => {
              page(0);
              show(list === item ? undefined : item);
            }}
          >
            {t(item)}
          </button>
        ))}
      </div>
      {list && (
        <Page {...target} revision={latest} offset={offset} serial={serial}>
          {(data) => {
            const count = list === "history" ? data.totalHistory : data.totalExports;
            return (
              <div className="sculta-list">
                {count === 0 && t("none")}
                {list === "history"
                  ? data.history.map((entry) => (
                      <button
                        type="button"
                        className="sculta-row"
                        key={entry.revision}
                        aria-pressed={entry.revision === revision}
                        onClick={() => browse(entry)}
                      >
                        <strong>r{entry.revision}</strong>
                        <span className="sculta-grow">{entry.action}</span>
                        {entry.empty ? t("empty") : entry.version}
                        {entry.revision === latest && t("head")}
                      </button>
                    ))
                  : data.exports.map((file) => (
                      <div key={file.path} className="sculta-file">
                        <strong>{file.path}</strong>
                        <div>
                          r{file.revision} · {file.part ?? t("whole")} · {file.format.toUpperCase()} ·{" "}
                          {file.bytes.toLocaleString()} B
                        </div>
                        {file.blend && <BlendReceipt report={file.blend} t={t} />}
                      </div>
                    ))}
                {(offset > 0 || count > 20) && <Pager offset={offset} count={count} t={t} page={page} />}
              </div>
            );
          }}
        </Page>
      )}
    </>
  );
}
function Pager({
  offset,
  count,
  t,
  page,
}: {
  readonly offset: number;
  readonly count: number;
  readonly t: Copy;
  readonly page: (n: number) => void;
}) {
  return (
    <div className="sculta-row">
      <button type="button" disabled={!offset} onClick={() => page(offset - 20)}>
        {t("newer")}
      </button>
      {offset + 1}–{Math.min(offset + 20, count)} / {count}
      <button type="button" disabled={offset + 20 >= count} onClick={() => page(offset + 20)}>
        {t("older")}
      </button>
    </div>
  );
}
