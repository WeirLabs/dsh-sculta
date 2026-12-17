import * as React from "react";
import { type Props, useFrame } from "./frame.js";
import { isHidden } from "./inspection.js";
import { Inspector } from "./inspector.js";
import { Parts } from "./parts.js";
export function Preview(props: Props) {
  const { t, history, empty, revision } = props;
  const { options, act, frame, hover, error, canvas, surface, failed, setFailed, retry } = useFrame(props);
  const hidden = React.useMemo(
    () =>
      frame &&
      frame.names.size > frame.groups.size &&
      [...frame.names.keys()].every((key) => frame.groups.has(key) || isHidden(frame, options, key)),
    [frame, options],
  );
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (
      event.key !== "Escape" ||
      !options.active ||
      event.defaultPrevented ||
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      event.shiftKey
    )
      return;
    event.stopPropagation();
    event.preventDefault();
    act({ kind: "clear" });
  };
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
    <section className="sculta-view" aria-label={t("guide")} onKeyDown={onKeyDown}>
      {placeholder}
      <div className="sculta-stage" style={empty ? { display: "none" } : undefined}>
        <canvas
          ref={canvas}
          tabIndex={0}
          aria-label={t("controls")}
          title={hover ? undefined : t("controls")}
        />
        {hover && frame && (
          <div className="sculta-hover" dir="auto">
            {frame.names.get(hover)}
          </div>
        )}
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
              <button type="button" onClick={() => act({ kind: "restore" })}>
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
            <button type="button" aria-pressed={options.wire} onClick={() => act({ kind: "wire" })}>
              {t("wire")}
            </button>
            <button type="button" aria-pressed={options.grid} onClick={() => act({ kind: "grid" })}>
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
          {frame && (
            <>
              <Inspector frame={frame} options={options} act={act} t={t} />
              <Parts frame={frame} options={options} act={act} t={t} />
            </>
          )}
        </>
      )}
    </section>
  );
}
