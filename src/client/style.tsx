import * as React from "react";

export const Cube = React.memo(function Cube() {
  return (
    <svg
      width="32"
      height="32"
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16 2 29 9v14l-13 7-13-7V9z" fill="currentColor" fillOpacity=".09" />
      <path d="M3 9l13 7 13-7M16 16v14M9.5 5.5l13 7v7L16 23" />
      <path d="M3 9l13 7v14L3 23z" fill="currentColor" fillOpacity=".16" />
    </svg>
  );
});
export const styles = `
.sculta { color:var(--dsw-alias-label-primary);font:inherit;font-size:13px;line-height:1.5;overflow-wrap:anywhere;min-width:0;box-sizing:border-box }
.sculta .sculta-row { display:flex;flex-wrap:wrap;align-items:center;gap:8px;color:var(--dsw-alias-label-secondary) }
.sculta strong { font-weight:600;color:var(--dsw-alias-label-primary) }
.sculta .sculta-grow { flex:1 0 auto;max-width:100% }
.sculta progress { display:block;width:100%;height:4px;accent-color:var(--dsw-alias-brand-primary) }
.sculta button { font:inherit;color:var(--dsw-alias-label-primary);border-radius:9px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);padding:5px 11px;min-width:32px;cursor:pointer }
.sculta button:disabled {opacity:.5;cursor:default}
.sculta button:hover:enabled {background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2)}
.sculta button:focus-visible {outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.sculta [role=alert] {color:var(--dsw-alias-state-error-primary);max-height:9em;overflow:auto;white-space:pre-wrap}
.sculta [role=alert] button {margin-inline-start:8px}
.sculta .sculta-tag {font-size:12px;padding:2px 8px;border-radius:20px;background:var(--dsw-alias-bg-layer-2);font-variant-numeric:tabular-nums}
.sculta .sculta-accent {color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 9%,transparent);border-color:transparent;font-weight:500}
.sculta-settings {margin-block:16px;padding:16px;border-radius:16px;border:1px solid var(--dsw-alias-border-l1)}
.sculta-settings .sculta-note {color:var(--dsw-alias-label-secondary);margin:4px 0 14px}
.sculta-settings .sculta-version {padding:12px 0;border-top:1px solid var(--dsw-alias-border-l1)}
.sculta-settings .sculta-version:last-child {padding-bottom:0}
.sculta-settings [role=status],.sculta-settings [role=alert] {margin-bottom:12px}
.sculta-preview {display:flex;flex-direction:column;gap:10px;height:100%;padding:12px;overflow:auto;scrollbar-gutter:stable;font-size:12px}
.sculta-view {display:contents}
/* The first pick must not resize or move the canvas under the second click. */
.sculta-preview .sculta-stage {flex:0 0 calc(100% - 260px);position:relative;border-radius:12px;background:radial-gradient(var(--dsw-alias-border-l2) .65px,transparent .9px) center/18px 18px,var(--dsw-alias-bg-base)}
.sculta-preview canvas {display:block;position:absolute;inset:0;width:100%;height:100%;cursor:grab}
.sculta-preview canvas:active {cursor:grabbing}
.sculta-preview .sculta-center {display:grid;justify-items:center;gap:8px;margin:auto;text-align:center;color:var(--dsw-alias-label-secondary);max-width:28ch;font-size:13px}
.sculta-preview .sculta-center svg {width:48px;height:48px;color:var(--dsw-alias-brand-primary);margin-bottom:6px}
.sculta-preview .sculta-center strong {font-size:15px}
.sculta-preview > *, .sculta-view > * {flex-shrink:0;min-width:0}
.sculta-preview .sculta-stage {min-height:180px;display:grid;place-items:center;overflow:hidden}
.sculta-preview canvas:focus-visible {outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-3px;border-radius:inherit}
.sculta-hover {pointer-events:none;position:absolute;top:10px;left:10px;max-width:calc(100% - 36px);padding:3px 8px;border-radius:7px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 0 0 1px var(--dsw-alias-border-l1);white-space:pre-wrap}
.sculta-inspector {display:grid;grid-template-columns:minmax(0,1fr);gap:6px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1)}
.sculta-inspector .sculta-part-name {font-size:14px}
.sculta-stats {display:flex;flex-wrap:wrap;gap:2px 12px;font-variant-numeric:tabular-nums}
.sculta .sculta-inspector button {padding:3px 8px}
.sculta-inspector .sculta-controls button {flex:1 0 auto;max-width:min(150px,100%)}
.sculta-part-name {flex:1;min-width:0;white-space:pre-wrap;text-align:start;overflow-wrap:anywhere}
.sculta button.sculta-part-name {background:transparent;border-color:transparent;padding-inline:6px}
.sculta button.sculta-part-name:disabled {opacity:1;color:var(--dsw-alias-label-secondary)}
.sculta-rows {position:relative;max-height:max(160px,28vh);overflow:auto;scrollbar-width:thin;padding-inline:4px;scroll-padding-block:5px}
.sculta .sculta-part {gap:5px}
.sculta .sculta-part input {width:16px;height:16px;cursor:pointer}
.sculta-overlay {position:relative;max-width:85%;padding:10px;line-height:1.6;border-radius:10px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 0 0 1px var(--dsw-alias-border-l1)}
.sculta-preview button {padding:5px 9px}
.sculta .sculta-danger {color:var(--dsw-alias-state-error-primary)}
.sculta .sculta-dot {color:var(--dsw-alias-brand-primary);font-size:10px}
.sculta :is(input:not([type=checkbox]),select) {box-sizing:border-box;min-width:0;max-width:100%;font:inherit;color:inherit;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l2);padding:6px 8px;border-radius:8px}
.sculta input:not([type=checkbox]) {flex:1 1 140px}
.sculta :is(input,select,summary):focus-visible {outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.sculta input[type=checkbox] {accent-color:var(--dsw-alias-brand-primary);vertical-align:middle}
.sculta-tabs,.sculta-tabs [role=tablist] {display:flex;align-items:center;gap:4px;min-width:0}
.sculta-tabs [role=tablist] {flex:1;overflow-x:auto;padding:4px;scrollbar-width:thin}
.sculta-tabs [role=tab] {display:flex;align-items:center;gap:6px;min-width:fit-content;white-space:nowrap;background:transparent;border-color:transparent;color:var(--dsw-alias-label-secondary)}
.sculta-tabs [role=tab] span:first-child {max-width:14ch;overflow:hidden;text-overflow:ellipsis}
.sculta button:is([aria-selected=true],[aria-pressed=true],[aria-expanded=true]) {color:var(--dsw-alias-brand-primary);background:color-mix(in srgb,currentColor 10%,transparent);border-color:color-mix(in srgb,currentColor 18%,transparent)}
.sculta select.sculta-picker {width:32px;cursor:pointer;padding:6px 3px;color:transparent;text-indent:-999px;background:var(--dsw-alias-bg-layer-1) center / 12px 6px no-repeat;appearance:none;background-image:linear-gradient(45deg,transparent 46%,var(--dsw-alias-label-primary) 46% 60%,transparent 60%),linear-gradient(-45deg,transparent 46%,var(--dsw-alias-label-primary) 46% 60%,transparent 60%);background-position:calc(50% - 3px) center,calc(50% + 3px) center;background-size:6px 6px}
.sculta .sculta-picker option {color:var(--dsw-alias-label-primary);text-indent:0}
.sculta-name {flex:1 1 7ch;min-width:0;font-size:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.sculta .sculta-controls {gap:4px}
.sculta-controls button {padding-inline:7px}
.sculta-form {box-sizing:border-box;margin:0;border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:12px;background:var(--dsw-alias-bg-base);display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.sculta-form label {display:grid;grid-template-columns:minmax(0,1fr);gap:4px}
.sculta-note {color:var(--dsw-alias-label-secondary)}
.sculta-blend-parts {display:grid;grid-template-columns:minmax(0,1fr);gap:6px;font-variant-numeric:tabular-nums}
.sculta-blend-part {display:grid;grid-template-columns:minmax(0,1fr);gap:3px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);padding:8px 10px;border-radius:10px}
.sculta-blend-part code,.sculta-target {white-space:pre-wrap;overflow-wrap:anywhere}
.sculta-blend-part label,.sculta-choice input {cursor:pointer}
.sculta-blend-part:has(input:checked) {border-color:var(--dsw-alias-brand-primary)}
.sculta-choice {display:flex;gap:6px;align-items:center;min-height:24px;font-weight:500}
.sculta-choice input {width:16px;height:16px;flex-shrink:0;margin:0}
.sculta-list {max-height:30vh;overflow:auto;scrollbar-width:thin}
.sculta-fold summary {cursor:pointer;font-weight:500;padding:8px 0;border-block:1px solid var(--dsw-alias-border-l1)}
.sculta-fold .sculta-row,.sculta-file {padding:5px 0;border-bottom:1px solid var(--dsw-alias-border-l1)}
.sculta-fold .sculta-grow {flex:1;min-width:0}
.sculta-records button {flex:1}
.sculta-list {display:grid;grid-template-columns:minmax(0,1fr);gap:5px;font-variant-numeric:tabular-nums}
.sculta-list button{text-align:start}
.sculta-list .sculta-row {justify-content:space-between}
`;
