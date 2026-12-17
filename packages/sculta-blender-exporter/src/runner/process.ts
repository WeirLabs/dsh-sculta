import { BlendError } from "../error.js";

interface Capture {
  readFrom(offset: number): { readonly text: string; readonly truncated?: boolean };
}

interface Service {
  spawn(spec: {
    readonly argv: readonly string[];
    readonly cwd: string;
    readonly signal: AbortSignal;
    readonly env: NodeJS.ProcessEnv;
    readonly graceMs: number;
    readonly stdio: {
      readonly stdin: "ignore";
      readonly stdout: { readonly maxBytes: number };
      readonly stderr: { readonly maxBytes: number };
    };
  }): {
    readonly done: Promise<{ readonly exitCode: number | null }>;
    readonly collected: { readonly stdout?: Capture; readonly stderr?: Capture };
    terminate(): void;
    waitForExit(signal?: AbortSignal): Promise<boolean>;
  };
}

export interface Execution {
  readonly root: string;
  readonly executable: string;
  readonly script?: string;
  readonly service: Service;
}

const logLimit = 16384;

export async function run(
  service: Service,
  argv: readonly string[],
  job: { readonly cwd: string; readonly signal: AbortSignal },
) {
  const { cwd, signal } = job;
  signal.throwIfAborted();
  // A managed host may overlay env rather than replace it.
  const cleared = Object.fromEntries(Object.keys(process.env).map((key) => [key, undefined]));
  const { SystemRoot } = process.env;
  const child = service.spawn({
    argv,
    cwd,
    signal,
    graceMs: 1000,
    stdio: { stdin: "ignore", stdout: { maxBytes: logLimit }, stderr: { maxBytes: logLimit } },
    env: {
      ...cleared,
      ...(process.platform === "win32" ? { SystemRoot } : {}),
      HOME: cwd,
      USERPROFILE: cwd,
      APPDATA: cwd,
      LOCALAPPDATA: cwd,
      TMPDIR: cwd,
      TEMP: cwd,
      TMP: cwd,
      BLENDER_USER_RESOURCES: cwd,
      LANG: "en_US.UTF-8",
    },
  });
  let finished: Awaited<typeof child.done>;
  let exited: boolean;
  const listener = new AbortController();
  const cancellation = new Promise<never>((_, reject) => {
    const interrupt = () => reject(signal.reason);
    signal.addEventListener("abort", interrupt, { once: true, signal: listener.signal });
    if (signal.aborted) interrupt();
  });
  try {
    finished = await Promise.race([child.done, cancellation]);
  } finally {
    listener.abort();
    try {
      child.terminate();
    } finally {
      exited = await child.waitForExit(AbortSignal.timeout(5000));
    }
  }
  if (!exited) throw new BlendError("PROCESS", "Blender did not exit cleanly.");
  signal.throwIfAborted();
  const stdout = child.collected.stdout?.readFrom(0);
  for (const log of [stdout, child.collected.stderr?.readFrom(0)]) {
    if (log && (log.truncated || Buffer.byteLength(log.text) >= logLimit))
      throw new BlendError("LIMIT", "Blender log limit exceeded.");
  }
  if (finished.exitCode !== 0) throw new BlendError("PROCESS", "Blender exited unsuccessfully.");
  const lines = stdout?.text.split(/\r?\n/).filter((line) => line.startsWith("SCULTA_BLEND"));
  const digest = /^SCULTA_BLEND ([a-f0-9]{64})$/.exec(lines?.[0] ?? "")?.[1];
  if (!digest || lines?.length !== 1)
    throw new BlendError("VERIFY", "Missing or ambiguous verification receipt.");
  return digest;
}
