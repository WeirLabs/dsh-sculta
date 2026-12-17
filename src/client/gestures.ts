import type { Vector2 } from "three";
import { coordinates } from "./picking.js";

export type Events = {
  readonly hover: (name: string | undefined) => void;
  readonly pick: (name: string | undefined, focus: boolean) => void;
};

type Click = { readonly name: string; readonly event: PointerEvent };

function nearby(start: PointerEvent, end: PointerEvent) {
  const distance = Math.hypot(end.clientX - start.clientX, end.clientY - start.clientY);
  return distance <= (start.pointerType === "touch" ? 8 : 4);
}

export function gestures(
  canvas: Pick<HTMLCanvasElement, "addEventListener"> & {
    readonly getBoundingClientRect: () => Parameters<typeof coordinates>[0];
  },
  hit: (point: Vector2) => string | undefined,
  events: Events,
) {
  const controller = new AbortController();
  const options = { signal: controller.signal };
  let start: PointerEvent | undefined;
  let last: Click | undefined;
  let frame: number | undefined;
  let pending: PointerEvent | undefined;
  let hovered: string | undefined;

  function hover(name: string | undefined) {
    if (name === hovered) return;
    hovered = name;
    events.hover(name);
  }
  function clearHover() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
    pending = undefined;
    hover(undefined);
  }
  function reset() {
    start = undefined;
    last = undefined;
    clearHover();
  }
  function down(event: PointerEvent) {
    if (start || !event.isPrimary || event.button !== 0 || event.ctrlKey || event.shiftKey || event.metaKey) {
      reset();
      return;
    }
    clearHover();
    start = event;
  }
  function move(event: PointerEvent) {
    if (start) {
      if (start.pointerId !== event.pointerId || !nearby(start, event) || event.buttons !== 1) reset();
      return;
    }
    if (event.buttons || !event.isPrimary || event.pointerType === "touch") return;
    pending = event;
    frame ??= requestAnimationFrame(() => {
      frame = undefined;
      const point = pending && coordinates(canvas.getBoundingClientRect(), pending);
      pending = undefined;
      hover(point && hit(point));
    });
  }
  function up(event: PointerEvent) {
    const point = coordinates(canvas.getBoundingClientRect(), event);
    if (
      !start ||
      start.pointerId !== event.pointerId ||
      event.button !== 0 ||
      !point ||
      !nearby(start, event)
    ) {
      reset();
      return;
    }
    start = undefined;
    const name = hit(point);
    const focus =
      last !== undefined &&
      last.name === name &&
      last.event.pointerType === event.pointerType &&
      event.timeStamp - last.event.timeStamp <= 400 &&
      nearby(last.event, event);
    last = name && !focus ? { name, event } : undefined;
    events.pick(name, focus);
  }
  canvas.addEventListener("pointerdown", down, options);
  canvas.addEventListener("pointermove", move, options);
  canvas.addEventListener("pointerup", up, options);
  canvas.addEventListener("pointercancel", reset, options);
  canvas.addEventListener("wheel", reset, options);
  canvas.addEventListener("pointerleave", () => (start ? reset() : clearHover()), options);
  // The normal implicit loss after pointerup must preserve double-click eligibility.
  canvas.addEventListener(
    "lostpointercapture",
    () => {
      if (start) reset();
    },
    options,
  );
  return {
    reset,
    clearHover,
    dispose() {
      controller.abort();
      reset();
    },
  };
}
