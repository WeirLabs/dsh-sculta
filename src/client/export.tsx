import * as React from "react";
import { exportFormats, type Format } from "../formats.js";
import type { Action, Details } from "../workspace-api.js";
import type { Copy } from "./remote.js";

type Props = {
  readonly t: Copy;
  readonly modelId: string;
  readonly revision: number;
  readonly data: Details;
  readonly run: (input: Action) => void;
};
export function ExportForm({ t, data, modelId, revision, run }: Props) {
  const [part, scope] = React.useState("");
  const [choice, choose] = React.useState<Format>("glb");
  const [path, edit] = React.useState<string>();
  const [confirm, ask] = React.useState(false);
  const available = part ? data.partFormats : data.formats;
  const formats = exportFormats.filter((f) => available.includes(f));
  const format = formats.find((f) => f === choice) ?? formats[0];
  const file = path ?? `model-${modelId.slice(0, 8)}-r${revision}.${format ?? "glb"}`;
  const valid = format && file.toLowerCase().endsWith(`.${format}`);
  const missing = exportFormats.filter((f) => f !== "fbx" && !formats.includes(f));
  if (confirm && format === "fbx")
    return (
      <>
        <strong>{t("runBlender")}</strong>
        <div>
          {part || t("whole")} · FBX · {file}
        </div>
        {t("static")}
        <div className="sculta-row">
          <button type="button" onClick={() => ask(false)}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className="sculta-accent"
            onClick={() =>
              run({ action: "export", modelId, revision, format, ...(part ? { part } : {}), path: file })
            }
          >
            {t("confirm")}
          </button>
        </div>
      </>
    );
  return (
    <>
      <label>
        {t("range")}
        <select value={part} onChange={(e) => scope(e.target.value)}>
          <option value="">{t("whole")}</option>
          {data.parts.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="sculta-note">{t("hiddenIncluded")}</div>
      <label>
        {t("format")}
        <select
          value={format ?? ""}
          onChange={(e) => {
            const next = formats.find((f) => f === e.target.value);
            if (next) {
              choose(next);
              if (valid && path) edit(file.slice(0, file.lastIndexOf(".") + 1) + next);
            }
          }}
        >
          {formats.map((f) => (
            <option key={f} value={f}>
              {f.toUpperCase()} ·{" "}
              {t(f === "png" ? "render" : f === "svg" ? "drawing" : f === "fbx" ? "mesh" : "model")}
            </option>
          ))}
        </select>
      </label>
      {missing.length > 0 && (
        <div>
          {t("unsupported")}: {missing.join(", ")}
        </div>
      )}
      {!formats.includes("fbx") && <div className="sculta-note">{t("configureHint")}</div>}
      {format === "obj" && <div>{t("obj")}</div>}
      <label>
        {t("path")}
        <input value={file} maxLength={1024} onChange={(e) => edit(e.target.value)} />
      </label>
      {!valid && format && (
        <div role="alert">
          {t("suffix")} .{format}
        </div>
      )}
      <button
        type="button"
        disabled={!valid}
        className="sculta-accent"
        onClick={() => {
          if (!format) return;
          if (format === "fbx") {
            ask(true);
            return;
          }
          run({ action: "export", modelId, revision, format, ...(part ? { part } : {}), path: file });
        }}
      >
        {t("save")}
      </button>
    </>
  );
}
