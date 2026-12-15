import * as React from "react";
import type { VersionRequest, VersionStatus } from "../versions/index.js";
import type { ClientProps } from "./remote.js";

type Change = { readonly action: "switch" | "install" | "update" | "remove"; readonly version: string };
export function choices(status: VersionStatus, version: string): readonly Change["action"][] {
  if (status.current === version) return [];
  if (status.installed.includes(version))
    return status.inUse.includes(version) || version === status.baseline ? ["switch"] : ["switch", "remove"];
  const newer = version.localeCompare(status.current, "en", { numeric: true }) > 0;
  return newer && status.available[0] === version ? ["install", "update"] : ["install"];
}

export function Settings({ api, t }: ClientProps) {
  const [status, setStatus] = React.useState<VersionStatus>();
  const [pending, confirm] = React.useState<Change>();
  const [running, setRunning] = React.useState<VersionRequest>();
  const [done, setDone] = React.useState<VersionRequest>();
  const [error, setError] = React.useState<string>();
  const controller = React.useRef<AbortController | null>(null);
  const run = React.useCallback(
    async (input: VersionRequest) => {
      if (controller.current) return;
      const job = new AbortController();
      controller.current = job;
      const { signal } = job;
      setRunning(input);
      setDone(undefined);
      setError(undefined);
      confirm(undefined);
      try {
        const result = await api.versions(input, signal);
        if (signal.aborted) return;
        if (!result.ok) throw result.error;
        const next = result.value;
        setStatus((old) => ({
          ...next,
          available: input.action === "check" ? next.available : (old?.available ?? []),
        }));
        if (input.action !== "list") setDone(input);
      } catch (reason) {
        if (!signal.aborted) setError(reason instanceof Error ? reason.message : "");
      } finally {
        if (!signal.aborted) {
          controller.current = null;
          setRunning(undefined);
        }
      }
    },
    [api],
  );
  React.useEffect(() => {
    void run({ action: "list" });
    return () => {
      controller.current?.abort();
      controller.current = null;
    };
  }, [run]);
  const locked = Boolean(running || pending);
  const latest = status?.available[0];
  return (
    <>
      <div className="sculta-row">
        <strong className="sculta-grow">{t("engines")}</strong>
        <button type="button" disabled={locked} onClick={() => void run({ action: "list" })}>
          {t("list")}
        </button>
        <button
          type="button"
          disabled={locked}
          className="sculta-accent"
          onClick={() => void run({ action: "check" })}
        >
          {t("check")}
        </button>
      </div>
      <div className="sculta-note">{t("scope")}</div>
      {running && (
        <div role="status">
          {t(running.action)} {running.version}…<progress aria-label={t(running.action)} />
        </div>
      )}
      {done && (
        <div role="status">
          {t(done.action)} {done.version} · {t("done")} {latest === status?.current && t("latest")}
        </div>
      )}
      {error !== undefined && (
        <div role="alert">
          {t("failure")}: {error}
          <button type="button" onClick={() => void run({ action: "list" })}>
            {t("list")}
          </button>
        </div>
      )}
      {status &&
        [...new Set([...status.installed, ...status.available])].map((version) => {
          const local = status.installed.includes(version);
          const selected = pending?.version === version;
          return (
            <div className="sculta-row sculta-version" key={version}>
              <strong>{version}</strong>
              {status.current === version && <span className="sculta-tag sculta-accent">{t("current")}</span>}
              {status.baseline === version && <span className="sculta-tag">{t("baseline")}</span>}
              {status.inUse.includes(version) && <span className="sculta-tag">{t("inUse")}</span>}
              <span className="sculta-grow">{t(local ? "local" : "available")}</span>
              {selected ? (
                <>
                  <strong>
                    {t(pending.action)} · {version}?
                  </strong>
                  <button type="button" onClick={() => confirm(undefined)}>
                    {t("cancel")}
                  </button>
                  <button type="button" className="sculta-accent" onClick={() => void run(pending)}>
                    {t("confirm")}
                  </button>
                </>
              ) : (
                choices(status, version).map((action) => (
                  <button
                    type="button"
                    key={action}
                    disabled={locked}
                    onClick={() => confirm({ action, version })}
                  >
                    {t(action)}
                  </button>
                ))
              )}
            </div>
          );
        })}
    </>
  );
}
