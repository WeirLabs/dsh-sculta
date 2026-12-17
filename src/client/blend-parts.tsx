import * as React from "react";
import en from "../../locale/en.json";
import type { BlendReview, Details } from "../workspace-api.js";
import type { Copy } from "./remote.js";

type Report = NonNullable<Details["exports"][number]["blend"]>;
type Part = BlendReview["analysis"]["parts"][number] | Report["parts"][number];
type Props = {
  readonly parts: readonly Part[];
  readonly t: Copy;
  readonly select?:
    | ((id: Part["id"]) => { readonly checked: boolean; readonly onChange: () => void })
    | undefined;
};
// The exporter sends English diagnostics, not locale keys. Preserve unknown reasons verbatim.
const reasons = new Map<string, keyof typeof en.ui>();
for (const key of Object.keys(en.ui)) {
  if (isLossKey(key)) reasons.set(en.ui[key], key);
}
function isLossKey(key: string): key is Extract<keyof typeof en.ui, `loss${string}`> {
  return key.startsWith("loss") && Object.hasOwn(en.ui, key);
}
export function BlendParts({ parts, t, select }: Props) {
  return (
    <div className="sculta-blend-parts">
      {parts.map((part) => {
        const loss = "loss" in part ? part.loss : undefined;
        const key = loss && reasons.get(loss.reason);
        const title = (
          <>
            <span className="sculta-row">
              <strong className="sculta-part-name">
                <bdi>{part.name}</bdi>
              </strong>
              <span className="sculta-tag">{t(part.state)}</span>
            </span>
            <span className="sculta-note">ID · {part.id}</span>
            {loss && (
              <span>
                {t("step")} {loss.step} · {t("line")} {loss.line} · <code>{loss.op}</code> —{" "}
                {key ? t(key) : loss.reason}
              </span>
            )}
          </>
        );
        return (
          <div className="sculta-blend-part" key={part.id}>
            {loss && select ? (
              <label>
                {title}
                <span className="sculta-choice">
                  <input type="checkbox" {...select(part.id)} /> {t("allowBake")}
                </span>
              </label>
            ) : (
              title
            )}
            {part.operations.length > 0 && <code>{part.operations.join(" → ")}</code>}
          </div>
        );
      })}
    </div>
  );
}
export const BlendReceipt = React.memo(function BlendReceipt({
  report,
  t,
}: {
  readonly report: Report;
  readonly t: Copy;
}) {
  return (
    <details className="sculta-fold">
      <summary>
        {t("blendReport")} · {report.parts.length} · Sculta {report.engineVersion} · Blender{" "}
        {report.blenderVersion} · {report.unit}
        {report.allBaked && <strong className="sculta-danger"> · {t("allBaked")}</strong>}
      </summary>
      <BlendParts t={t} parts={report.parts} />
    </details>
  );
});
