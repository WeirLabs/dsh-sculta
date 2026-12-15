import * as React from "react";
import { type Props, useFrame } from "./frame.js";
import { toggle } from "./selection.js";
export function Preview(props: Props) {
  const { t, history, empty, revision } = props;
  const { options, change, frame, error, canvas, surface, failed, setFailed, retry } = useFrame(props);
  const names = React.useMemo(() => frame?.names ?? [], [frame]);
  const hidden = names.length > 0 && names.every((name) => options.hidden.has(name));
  const restore = () => change({ ...options, hidden: new Set() });
  const placeholder = empty ? (
    <div className="sculta-center">
      <strong>{t("empty")}</strong>
      {!history && t("start")}
    </div>
  ) : null;
  if (failed && empty) return placeholder;
  if (failed)
    return (
      <div role="alert">
        {t("renderError")}
        <button type="button" onClick={() => setFailed(false)}>
          {t("retry")}
        </button>
      </div>
    );
  return (
    <>
      {placeholder}
      <div className="sculta-stage" style={empty ? { display: "none" } : undefined}>
        <canvas ref={canvas} aria-label={t("guide")} title={t("controls")} />
        {error !== undefined ? (
          <div className="sculta-overlay" role="alert">
            {t("previewError")}: {error}
            <button type="button" onClick={retry}>
              {t("retry")}
            </button>
          </div>
        ) : frame?.revision !== revision ? (
          <div className="sculta-overlay" role="status">
            {t("loading")}
            <progress aria-label={t("loading")} />
          </div>
        ) : (
          hidden && (
            <div className="sculta-overlay">
              <button type="button" onClick={restore}>
                {t("showAll")}
              </button>
            </div>
          )
        )}
      </div>
      {!empty && (
        <>
          {frame && frame.revision !== revision && (
            <div role="status">
              {t("shown")} {frame.revision}
            </div>
          )}
          <div className="sculta-row sculta-controls">
            <button
              type="button"
              aria-pressed={options.wire}
              onClick={() => change({ ...options, wire: !options.wire })}
            >
              {t("wire")}
            </button>
            <button
              type="button"
              aria-pressed={options.grid}
              onClick={() => change({ ...options, grid: !options.grid })}
            >
              {t("grid")}
            </button>
            <span className="sculta-grow" />
            <button
              type="button"
              aria-label={t("zoomOut")}
              title={t("zoomOut")}
              onClick={() => surface.current?.zoom(0.8)}
            >
              −
            </button>
            <button
              type="button"
              aria-label={t("zoomIn")}
              title={t("zoomIn")}
              onClick={() => surface.current?.zoom(1.25)}
            >
              +
            </button>
            <button type="button" onClick={() => surface.current?.reset()}>
              {t("reset")}
            </button>
          </div>
          <details className="sculta-fold">
            <summary>
              {t("parts")} · {names.length}
            </summary>
            <div className="sculta-row">
              <span className="sculta-grow">{t("controls")}</span>
              <button type="button" onClick={restore}>
                {t("showAll")}
              </button>
            </div>
            {names.map((name) => (
              <div key={name} className="sculta-row">
                <label className="sculta-grow">
                  <input
                    type="checkbox"
                    checked={!options.hidden.has(name)}
                    onChange={() => change(toggle(options, name))}
                  />{" "}
                  {name}
                </label>
                <button
                  type="button"
                  disabled={!frame}
                  onClick={() => {
                    if (options.hidden.has(name)) change(toggle(options, name));
                    surface.current?.focus(name);
                  }}
                >
                  {t("focus")}
                </button>
              </div>
            ))}
          </details>
        </>
      )}
    </>
  );
}
