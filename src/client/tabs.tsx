import * as React from "react";
import type { ModelView } from "../workspace-api.js";
import type { Copy } from "./remote.js";

type Props = {
  readonly models: readonly ModelView[];
  readonly current: ModelView | undefined;
  readonly t: Copy;
  readonly select: (id: string) => void;
  readonly create: () => void;
  readonly writable: boolean;
};
export function Tabs({ models, current, t, select, create, writable }: Props) {
  const [seen, setSeen] = React.useState(() => new Map(models.map((m) => [m.modelId, m.revision])));
  const active = React.useRef<HTMLButtonElement>(null);
  const add = React.useRef<HTMLButtonElement>(null);
  const previous = React.useRef(current?.modelId);
  React.useLayoutEffect(() => {
    if (previous.current && !models.some((m) => m.modelId === previous.current))
      (active.current ?? add.current)?.focus();
    previous.current = current?.modelId;
    if (current && seen.get(current.modelId) !== current.revision)
      setSeen(new Map(seen).set(current.modelId, current.revision));
  }, [models, current, seen]);
  React.useLayoutEffect(() => {
    if (active.current?.value === current?.modelId)
      active.current?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current?.modelId]);
  const status = (m: ModelView) =>
    m.busy
      ? t("busy")
      : m.error
        ? t("failure")
        : m !== current && seen.get(m.modelId) !== m.revision
          ? t("updated")
          : "";
  return (
    <div className="sculta-tabs">
      {current && (
        <>
          <div role="tablist" aria-label={t("models")}>
            {models.map((m, i) => {
              const label = status(m);
              return (
                <button
                  key={m.modelId}
                  type="button"
                  role="tab"
                  ref={m === current ? active : null}
                  value={m.modelId}
                  aria-selected={m === current}
                  tabIndex={m === current ? 0 : -1}
                  title={[m.name, label].filter(Boolean).join(" · ")}
                  onClick={() => select(m.modelId)}
                  onKeyDown={(e) => {
                    const keys: Readonly<Record<string, number>> = {
                      ArrowLeft: (i + models.length - 1) % models.length,
                      ArrowRight: (i + 1) % models.length,
                      Home: 0,
                      End: models.length - 1,
                    };
                    const next = keys[e.key];
                    if (next === undefined) return;
                    e.preventDefault();
                    const target = models[next];
                    if (target) select(target.modelId);
                    e.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
                  }}
                >
                  <span>{m.name}</span>
                  {label && (
                    <span role="img" aria-label={label} className={m.error ? "sculta-danger" : "sculta-dot"}>
                      {m.busy ? "…" : m.error ? "!" : "●"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {models.length > 1 && (
            <select
              className="sculta-picker"
              aria-label={t("models")}
              value={current.modelId}
              onChange={(e) => select(e.target.value)}
            >
              {models.map((m) => (
                <option key={m.modelId} value={m.modelId}>
                  {m.name} {status(m)}
                </option>
              ))}
            </select>
          )}
        </>
      )}
      {writable && (
        <button type="button" ref={add} title={t("create")} aria-label={t("create")} onClick={create}>
          ＋{!current && t("create")}
        </button>
      )}
    </div>
  );
}
