import * as React from "react";
import type { Display } from "./geometry.js";
import type { Frame, Intent } from "./inspection.js";
import type { Copy } from "./remote.js";

export type InspectorProps = {
  readonly t: Copy;
  readonly frame: Frame;
  readonly options: Display;
  readonly act: (action: Intent) => void;
};

export const Inspector = React.memo(function Inspector({ t, frame, options, act }: InspectorProps) {
  const { active, isolated } = options;
  if (active === undefined) return null;
  const stats = frame.statistics.get(active);
  const missing = t("unavailable");
  const size = stats?.size && frame.unit ? `${stats.size.join(" × ")} ${frame.unit}` : missing;
  const tight = stats?.watertight === undefined ? missing : t(stats.watertight ? "yes" : "no");
  return (
    <div className="sculta-inspector">
      <div className="sculta-row">
        <strong dir="auto" className="sculta-part-name">
          {frame.names.get(active)}
        </strong>
        <span className="sculta-tag">
          {t("revision")} {frame.revision}
        </span>
        <button
          type="button"
          aria-label={t("clearSelection")}
          title={`${t("clearSelection")} (Esc)`}
          onClick={() => act({ kind: "clear" })}
        >
          ×
        </button>
      </div>
      <div className="sculta-stats sculta-note">
        <span>
          {t("size")} (X/Y/Z) <strong>{size}</strong>
        </span>
        <span>
          {t("vertices")} <strong>{stats?.verts ?? missing}</strong>
        </span>
        <span>
          {t("faces")} <strong>{stats?.faces ?? missing}</strong>
        </span>
        <span>
          {t("watertight")} <strong>{tight}</strong>
        </span>
      </div>
      <div className="sculta-row sculta-controls">
        <button type="button" onClick={() => act({ kind: "focus", name: active })}>
          {t("focus")}
        </button>
        <button type="button" onClick={() => act({ kind: "toggle", name: active })}>
          {t("hide")}
        </button>
        <button type="button" aria-pressed={isolated ?? false} onClick={() => act({ kind: "isolate" })}>
          {t(isolated ? "exitIsolation" : "isolate")}
        </button>
      </div>
    </div>
  );
});
