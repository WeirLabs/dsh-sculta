import * as React from "react";
import { isHidden } from "./inspection.js";
import type { InspectorProps } from "./inspector.js";

export const Parts = React.memo(function Parts({ t, frame, options, act }: InspectorProps) {
  const { active, isolated } = options;
  const list = React.useRef<HTMLDivElement>(null);
  const selected = React.useRef<HTMLDivElement>(null);
  const reveal = React.useCallback(() => {
    const box = list.current;
    const row = selected.current;
    if (!box?.clientHeight || !row) return;
    const top = row.offsetTop;
    const end = top + row.offsetHeight;
    if (top < box.scrollTop || end > box.scrollTop + box.clientHeight)
      box.scrollTop = top - Math.max(0, (box.clientHeight - row.offsetHeight) / 2);
  }, []);
  React.useLayoutEffect(() => {
    if (active && frame.names.has(active)) reveal();
  }, [active, frame, reveal]);
  const path = active ? frame.ancestors.get(active) : undefined;
  return (
    <details className="sculta-fold" onToggle={reveal}>
      <summary>
        {t("parts")} · {frame.names.size - frame.groups.size}
      </summary>
      <div className="sculta-row">
        <span className="sculta-grow">{t("partsHint")}</span>
        <button type="button" onClick={() => act({ kind: "restore" })}>
          {t("showAll")}
        </button>
      </div>
      <div className="sculta-rows" ref={list}>
        {Array.from(frame.names, ([name, label]) => {
          const group = frame.groups.has(name);
          const current = active === name;
          const hidden = isHidden(frame, options, name);
          const filtered = isolated && !current && !path?.includes(name);
          const state = hidden ? t("hidden") : filtered ? t("filtered") : undefined;
          const content = (
            <>
              <bdi>{label}</bdi>
              {name !== label && <span className="sculta-note">{name.slice(label.length)}</span>}
              {state && <span className="sculta-note"> · {state}</span>}
            </>
          );
          return (
            <div
              className="sculta-row sculta-part"
              key={name}
              ref={current ? selected : null}
              style={{ paddingInlineStart: Math.min(frame.ancestors.get(name)?.length ?? 0, 3) * 10 }}
            >
              <input
                type="checkbox"
                aria-label={`${t("visible")} · ${name}`}
                checked={!options.hidden.has(name)}
                onChange={() => act({ kind: "toggle", name })}
              />
              {group ? (
                <strong className="sculta-part-name">
                  {t("group")} · {content}
                </strong>
              ) : (
                <button
                  type="button"
                  className="sculta-part-name"
                  aria-pressed={current}
                  disabled={hidden}
                  onClick={() => act({ kind: "select", name })}
                >
                  {current && <span aria-hidden="true">✓ </span>}
                  {content}
                </button>
              )}
              <button
                type="button"
                aria-label={`${t("focus")} · ${name}`}
                onClick={() => act({ kind: "focus", name })}
              >
                {t("focus")}
              </button>
            </div>
          );
        })}
      </div>
    </details>
  );
});
