import { expect, it, vi } from "vitest";
import { type CommandContext, commandEnd, commandStart, registerCommands } from "../src/commands.js";

const commandId = "cmd-abcd1234-1";
const start = { commandId, name: "sculta-workspace", source: { kind: "user" } };
const receipt = JSON.stringify({ version: 1, model: "A" });

it("pairs the user command id with its verbatim receipt", () => {
  const data = { commandId, kind: "success", text: receipt };
  const end = commandEnd({ type: "command/done", data });
  expect(end).toEqual({ id: commandStart({ type: "command/run", data: start }), text: receipt });
});

it.each([{ name: "other" }, { args: receipt }, { source: { kind: "agent" } }, { commandId: "" }])(
  "ignores unrelated command runs: %o",
  (patch) => {
    const event = { type: "command/run", data: { ...start, ...patch } };
    expect(commandStart(event)).toBeUndefined();
  },
);

it("never treats a receipt-shaped error as a success", () => {
  const data = { commandId, kind: "error", text: receipt };
  expect(commandEnd({ type: "command/done", data })).toEqual({ id: commandId, text: null });
});

type Definition = Parameters<CommandContext["commands"]["register"]>[0];
type Invocation = Parameters<Definition["handler"]>[0];

it.each(["agent", "signal", "text", "replay"])(
  "rejects a mismatched or spent capability: %s",
  async (variant) => {
    const agent = { session: { id: "a" } };
    const operation = vi.fn(async () => receipt);
    let command: Definition | undefined;
    const run = registerCommands({
      agents: { get: () => agent },
      commands: {
        register(definition) {
          command = definition;
          return () => {
            command = undefined;
          };
        },
        find: () => command,
        async execute(...[target, , attachments, signal]) {
          if (!command) return;
          const invocation: Invocation = { agent: target, attachments, signal, rawInput: "" };
          if (variant === "replay") await command.handler(invocation);
          const result = await command.handler({
            ...invocation,
            agent: variant === "agent" ? { session: { id: "b" } } : target,
            signal: variant === "signal" ? new AbortController().signal : signal,
            rawInput: variant === "text" ? receipt : "",
          });
          return { result };
        },
      },
    });
    await expect(run("a", new AbortController().signal, operation)).rejects.toMatchObject({
      name: "InvalidStateError",
    });
    expect(operation).toHaveBeenCalledTimes(variant === "replay" ? 1 : 0);
  },
);

it.each(["throw", "reject", "alter"])(
  "reports an uncertain commit when the host can %s after publication",
  async (mode) => {
    const agent = { session: { id: "export" } };
    const publish = vi.fn(async () => receipt);
    let command: Definition | undefined;
    const dispatch = registerCommands({
      agents: { get: () => agent },
      commands: {
        register(definition) {
          command = definition;
          return () => {
            command = undefined;
          };
        },
        find: () => command,
        async execute(...[target, , attachments, signal]) {
          if (!command) return;
          await command.handler({ agent: target, attachments, signal, rawInput: "" });
          if (mode === "throw") throw new TypeError("/private/service.log");
          return { result: { kind: mode === "reject" ? "error" : "success", text: "{}" } };
        },
      },
    });
    const done = dispatch(agent.session.id, new AbortController().signal, publish);
    await expect(done).rejects.toThrow(/^SCULTA_UNCONFIRMED:/);
    expect(publish).toHaveBeenCalledOnce();
  },
);
