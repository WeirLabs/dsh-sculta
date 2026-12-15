import * as React from "react";
import type { BlenderInput, BlenderStatus } from "../workspace-api.js";
import type { ClientProps } from "./remote.js";

export function Blender({ api, t }: ClientProps) {
  const [status, setStatus] = React.useState<BlenderStatus>();
  const [path, edit] = React.useState("");
  const [pending, confirm] = React.useState<BlenderInput>();
  const [error, fail] = React.useState<string>();
  const [busy, wait] = React.useState(false);
  const controller = React.useRef<AbortController | null>(null);
  const run = React.useCallback(
    async (input: BlenderInput) => {
      if (controller.current) return;
      controller.current = new AbortController();
      const { signal } = controller.current;
      wait(true);
      fail(undefined);
      confirm(undefined);
      try {
        const result = await api.blender(input, signal);
        if (signal.aborted) return;
        if (!result.ok) throw result.error;
        setStatus(result.value);
        if (result.value.ready || input.action === "clear") edit("");
      } catch (reason) {
        if (!signal.aborted) fail(reason instanceof Error ? reason.message : String(reason));
      } finally {
        if (!signal.aborted) {
          controller.current = null;
          wait(false);
        }
      }
    },
    [api],
  );
  React.useEffect(() => {
    void run({ action: "status" });
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [run]);
  return (
    <div className="sculta-version">
      <div className="sculta-row">
        <strong className="sculta-grow">{t("blender")}</strong>
        {status && (
          <span className="sculta-tag">
            {t(status.ready ? "ready" : "inactive")} {status.version}
          </span>
        )}
      </div>
      <div className="sculta-note">{t("blenderHint")}</div>
      {busy && <progress aria-label={t("blender")} />}
      {(error || status?.error) && <div role="alert">{error ?? status?.error}</div>}
      {pending ? (
        <>
          <div>
            {pending.action === "configure" ? (
              <>
                {t("probe")}
                <div>
                  <code>{pending.path}</code>
                </div>
              </>
            ) : (
              t("disable")
            )}
          </div>
          <div className="sculta-row">
            <button type="button" onClick={() => confirm(undefined)}>
              {t("cancel")}
            </button>
            <button type="button" className="sculta-accent" onClick={() => void run(pending)}>
              {t("confirm")}
            </button>
          </div>
        </>
      ) : (
        <div className="sculta-row">
          <input
            value={path}
            autoComplete="off"
            spellCheck={false}
            maxLength={4096}
            aria-label={t("executable")}
            placeholder={t("executable")}
            disabled={busy}
            onChange={(e) => edit(e.target.value)}
          />
          <button
            type="button"
            disabled={busy || !path.trim()}
            className="sculta-accent"
            onClick={() => confirm({ action: "configure", path: path.trim() })}
          >
            {t("configure")}
          </button>
          <button type="button" disabled={busy} onClick={() => confirm({ action: "clear" })}>
            {t("clear")}
          </button>
        </div>
      )}
    </div>
  );
}
