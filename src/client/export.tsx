import * as React from "react";
import { exportFormats, type Format } from "../formats.js";
import type { Action, Details } from "../workspace-api.js";
import { BlendPanel, type Review } from "./blend.js";
import { FbxReviewContext, useFbx } from "./fbx.js";
import type { Copy } from "./remote.js";

type Props = {
  readonly t: Copy;
  readonly modelId: string;
  readonly revision: number;
  readonly data: Details;
  readonly run: (input: Action) => void;
  readonly review: Review | undefined;
  readonly clearFeedback: () => void;
};
export function ExportForm({ t, data, modelId, revision, run, review, clearFeedback }: Props) {
  const [part, scope] = React.useState("");
  const [choice, choose] = React.useState<Format>("glb");
  const [path, edit] = React.useState<string>();
  const fbxReview = React.useContext(FbxReviewContext);
  const available = part ? data.partFormats : data.formats;
  const formats = exportFormats.filter(
    (f) => available.includes(f) && (f !== "blend" || review) && (f !== "fbx" || fbxReview),
  );
  const format = formats.find((f) => f === choice) ?? formats[0];
  const file = path ?? `model-${modelId.slice(0, 8)}-r${revision}.${format ?? "glb"}`;
  const valid = format && file.toLowerCase().endsWith(`.${format}`);
  const missing = exportFormats.filter((f) => f !== "fbx" && f !== "blend" && !formats.includes(f));
  const inactive = [
    fbxReview && !formats.includes("fbx") && "FBX",
    review && !formats.includes("blend") && ".blend",
  ].filter(Boolean);
  const target = { modelId, revision, ...(part ? { part } : {}), path: file };
  const fbx = useFbx(format === "fbx" && valid ? { ...target, format } : undefined, fbxReview, t);
  const { plan } = fbx;
  if (plan)
    return (
      <>
        <strong>{t("runBlender")}</strong>
        <div>
          {plan.request.part ?? t("whole")} · FBX · {plan.request.path}
        </div>
        {t("static")}
        <div className="sculta-row">
          <button type="button" onClick={fbx.reset}>
            {t("cancel")}
          </button>
          <button
            type="button"
            className="sculta-accent"
            onClick={() => {
              plan.confirm(run);
              fbx.reset();
            }}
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
              {t(
                f === "png"
                  ? "render"
                  : f === "svg"
                    ? "drawing"
                    : f === "fbx"
                      ? "mesh"
                      : f === "blend"
                        ? "project"
                        : "model",
              )}
            </option>
          ))}
        </select>
      </label>
      {missing.length > 0 && (
        <div>
          {t("unsupported")}: {missing.join(", ")}
        </div>
      )}
      {inactive.length > 0 && (
        <div className="sculta-note">
          {inactive.join(" / ")} · {t("configureHint")}
        </div>
      )}
      {!fbxReview && <div className="sculta-note">FBX · {t("denied")}</div>}
      {!review && <div className="sculta-note">.blend · {t("denied")}</div>}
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
      {fbx.error !== undefined && <div role="alert">{fbx.error}</div>}
      {format === "blend" && review ? (
        <BlendPanel
          key={JSON.stringify(target)}
          t={t}
          target={{ ...target, format }}
          review={review}
          run={run}
          valid={!!valid}
          clearFeedback={clearFeedback}
        />
      ) : (
        <button
          type="button"
          disabled={!valid || fbx.busy}
          className="sculta-accent"
          onClick={() => {
            if (!format || format === "blend") return;
            if (format === "fbx") {
              clearFeedback();
              void fbx.start();
              return;
            }
            run({ action: "export", ...target, format });
          }}
        >
          {t("save")}
        </button>
      )}
    </>
  );
}
