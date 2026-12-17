import type { Vector2 } from "three";
import { afterEach, expect, it, vi } from "vitest";
import { gestures } from "../src/client/gestures.js";

function fixture() {
  const canvas = Object.assign(new EventTarget(), {
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
  });
  const pick = vi.fn();
  const hover = vi.fn();
  const hit = vi.fn((point: Vector2) => (point.x > 0.8 ? undefined : point.x < 0 ? "A" : "B"));
  const input = gestures(canvas, hit, { hover, pick });
  function send(type: string, values: PointerEventInit = {}) {
    canvas.dispatchEvent(
      Object.assign(new Event(type), {
        clientX: 50,
        clientY: 50,
        button: 0,
        buttons: 0,
        pointerId: 1,
        isPrimary: true,
        pointerType: "mouse",
        ...values,
      }),
    );
  }
  function click(values: PointerEventInit = {}) {
    send("pointerdown", values);
    send("pointerup", values);
    send("lostpointercapture", values);
  }
  return { send, click, input, pick, hover, hit, canvas };
}

afterEach(() => vi.unstubAllGlobals());

it.each(["mouse", "touch", "pen"])("selects immediately once on %s release", (pointerType) => {
  const { send, click, pick } = fixture();
  click({ pointerType });
  send("click");
  expect(pick.mock.calls).toEqual([["B", false]]);
});

it("clears the selection on a valid blank tap", () => {
  const { click, pick } = fixture();
  click({ clientX: 95, pointerType: "touch" });
  expect(pick.mock.calls).toEqual([[undefined, false]]);
});

it("focuses exactly once for a double-click without handling synthetic clicks", () => {
  const { click, send, pick } = fixture();
  click();
  click();
  send("dblclick");
  expect(pick.mock.calls).toEqual([
    ["B", false],
    ["B", true],
  ]);
});

it("doesn't focus across a part boundary even a pixel apart", () => {
  const { click, pick } = fixture();
  click({ clientX: 49 });
  click();
  expect(pick.mock.calls).toEqual([
    ["A", false],
    ["B", false],
  ]);
});

it.each(["wheel", "pointercancel", "lostpointercapture", "pointerleave"])(
  "rejects %s without swallowing the next click",
  (type) => {
    const { send, click, pick } = fixture();
    send("pointerdown");
    send(type);
    send("pointerup");
    click();
    expect(pick.mock.calls).toEqual([["B", false]]);
  },
);

it.each([{ button: 2 }, { button: 1 }, { ctrlKey: true }, { shiftKey: true }])(
  "ignores pan or zoom input %o",
  (values) => {
    const { click, pick } = fixture();
    click(values);
    expect(pick).not.toHaveBeenCalled();
  },
);

it.each(["mouse", "touch"])("ignores an out-and-back %s drag", (pointerType) => {
  const { send, pick } = fixture();
  send("pointerdown", { pointerType });
  send("pointermove", { pointerType, buttons: 1, clientX: 60 });
  send("pointermove", { pointerType, buttons: 1 });
  send("pointerup", { pointerType });
  expect(pick).not.toHaveBeenCalled();
});

it("ignores both releases after a pinch", () => {
  const { send, pick } = fixture();
  const first = { pointerType: "touch" };
  const second = { ...first, pointerId: 2, isPrimary: false };
  send("pointerdown", first);
  send("pointerdown", second);
  send("pointerup", second);
  send("pointerup", first);
  expect(pick).not.toHaveBeenCalled();
});

it("rejects a release just outside the captured canvas", () => {
  const { send, pick } = fixture();
  send("pointerdown", { clientX: 99 });
  send("pointerup", { clientX: 101 });
  expect(pick).not.toHaveBeenCalled();
});

it("rejects navigation or frame replacement between press and release", () => {
  const { send, click, input, pick } = fixture();
  click();
  send("pointerdown");
  input.reset();
  send("pointerup");
  click();
  expect(pick.mock.calls).toEqual([
    ["B", false],
    ["B", false],
  ]);
});

function animation() {
  const callbacks = new Map<number, FrameRequestCallback>();
  let id = 0;
  vi.stubGlobal("requestAnimationFrame", (fn: FrameRequestCallback) => {
    callbacks.set(++id, fn);
    return id;
  });
  vi.stubGlobal("cancelAnimationFrame", (key: number) => callbacks.delete(key));
  return () => {
    for (const fn of callbacks.values()) fn(16);
    callbacks.clear();
  };
}

it("coalesces movement to one ray per frame and reports only hover transitions", () => {
  const tick = animation();
  const { send, hover, hit } = fixture();
  send("pointermove", { clientX: 45 });
  send("pointermove");
  tick();
  send("pointermove");
  tick();
  send("pointerleave");
  send("pointermove", { pointerType: "touch" });
  tick();
  expect(hit).toHaveBeenCalledTimes(2);
  expect(hover.mock.calls).toEqual([["B"], [undefined]]);
});

it("cancels pending hover and detaches old input on retry", () => {
  const tick = animation();
  const { input, send, hit, canvas, click, pick } = fixture();
  send("pointermove");
  input.dispose();
  const retry = gestures(canvas, () => "C", { hover: vi.fn(), pick });
  tick();
  click();
  retry.dispose();
  expect(hit).not.toHaveBeenCalled();
  expect(pick.mock.calls).toEqual([["C", false]]);
});
