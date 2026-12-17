import { expect, it, vi } from "vitest";
import { prepareFbx } from "../src/client/fbx.js";
import type { Action, FbxRequest, FbxReview } from "../src/workspace-api.js";

const target = { modelId: "copy", revision: 0, path: "out/copy.fbx", format: "fbx" } as const;
const ticket = "1052a504-d39e-440d-82bc-1c531175e985";
function approved(value: string) {
  return { ok: true, value: { ticket: value, blenderVersion: "4.5.18" } } as const;
}

it.each([target, { ...target, part: "pin", revision: 3 }])(
  "confirms the original FBX scope exactly once for %o",
  async (scope: FbxRequest) => {
    const signal = new AbortController().signal;
    const review = vi.fn(async () => approved(ticket));
    const run = vi.fn<(input: Action) => void>();
    const form = { ...scope };
    const pending = prepareFbx(form, review, signal);
    form.path = "changed.fbx";
    const plan = await pending;
    expect(review.mock.calls).toEqual([[scope, signal]]);
    expect(plan?.request).toEqual(scope);
    plan?.confirm(run);
    plan?.confirm(run);
    expect(run.mock.calls).toEqual([[{ action: "export", ...scope, ticket }]]);
  },
);

it("reviews again after cancellation and only accepts the new ticket", async () => {
  const first = new AbortController();
  const fresh = "295eca35-bfa6-4a14-b3cb-27fd533cb241";
  const review = vi.fn(async () => approved(fresh)).mockResolvedValueOnce(approved(ticket));
  const previous = await prepareFbx(target, review, first.signal);
  first.abort();
  const run = vi.fn();
  const current = await prepareFbx(target, review, new AbortController().signal);
  previous?.confirm(run);
  current?.confirm(run);
  expect(run.mock.calls).toEqual([[{ action: "export", ...target, ticket: fresh }]]);
});

it.each([approved(ticket), { ok: false, error: new RangeError() }] as const)(
  "discards delayed FBX replies after a target change (ok=$ok)",
  async (reply) => {
    const controller = new AbortController();
    const pending = prepareFbx(target, async () => reply, controller.signal);
    controller.abort();
    await expect(pending).resolves.toBeUndefined();
  },
);

it("surfaces an unsuccessful review instead of offering confirmation", async () => {
  const error = new RangeError();
  const pending = prepareFbx(target, async () => ({ ok: false, error }), new AbortController().signal);
  await expect(pending).rejects.toBe(error);
});

it("does not offer FBX confirmation without a ticket", async () => {
  const reply: FbxReview = { ticket: "", blenderVersion: "4.5.18" };
  const pending = prepareFbx(target, async () => ({ ok: true, value: reply }), new AbortController().signal);
  await expect(pending).resolves.toBeUndefined();
});

it("rejects BLEND permissions before requesting FBX review", async () => {
  const mixed = { ...target, allowBake: ["a".repeat(24)] };
  const review = vi.fn(async () => approved(ticket));
  await expect(prepareFbx(mixed, review, new AbortController().signal)).resolves.toBeUndefined();
  expect(review).not.toHaveBeenCalled();
});
