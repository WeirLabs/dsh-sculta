import { z } from "zod";
import { name as packageName } from "../package.json";
import { previewPayload } from "./preview.js";
import {
  actionResult,
  actions,
  blenderInput,
  blenderStatus,
  blendRequest,
  blendReview,
  details,
  fbxRequest,
  fbxReview,
  modelId,
  revision,
} from "./workspace-api.js";

// One descriptor table for Host validation, access checks and Client arity.
function codec(typeSymbol: string, schema: z.ZodType) {
  return { mode: "strict", typeSymbol, create: () => schema } as const;
}
function parameter(name: string, schema: z.ZodType) {
  return { name, wire: name, source: "json", codec: codec(name, schema) } as const;
}
const direct = {
  service: "sculta",
  namespace: "sculta",
  invocation: { kind: "direct" },
  cancellation: { parameter: "signal" },
} as const;
const versionInput = z.strictObject({
  action: z.enum(["list", "check", "install", "update", "switch", "remove"]),
  version: z.string().max(32).optional(),
});
const session = parameter("sessionId", z.string().min(1));
const selection = [session, parameter("modelId", modelId), parameter("revision", revision)];
export const contribution = {
  package: packageName,
  descriptors: [
    {
      ...direct,
      id: `${packageName}#act`,
      method: "act",
      parameters: [session, parameter("input", actions)],
      result: codec("ActionResult", actionResult),
    },
    {
      ...direct,
      id: `${packageName}#blendReview`,
      method: "blendReview",
      parameters: [session, parameter("input", blendRequest)],
      result: codec("BlendReview", blendReview),
    },
    {
      ...direct,
      id: `${packageName}#fbxReview`,
      method: "fbxReview",
      parameters: [session, parameter("input", fbxRequest)],
      result: codec("FbxReview", fbxReview),
    },
    {
      ...direct,
      id: `${packageName}#details`,
      method: "details",
      parameters: [...selection, parameter("offset", revision)],
      result: codec("Details", details),
    },
    {
      ...direct,
      id: `${packageName}#blender`,
      method: "blender",
      parameters: [parameter("input", blenderInput)],
      result: codec("BlenderStatus", blenderStatus),
    },
    {
      ...direct,
      id: `${packageName}#versions`,
      method: "versions",
      parameters: [parameter("input", versionInput)],
      result: codec(
        "VersionStatus",
        z.object({
          baseline: z.string(),
          current: z.string(),
          installed: z.array(z.string()),
          available: z.array(z.string()),
          inUse: z.array(z.string()),
        }),
      ),
    },
    {
      ...direct,
      id: `${packageName}#preview`,
      method: "preview",
      parameters: selection,
      result: {
        ...codec("Preview", previewPayload),
        encode(value: unknown, writeBytes: (bytes: Uint8Array, path: readonly string[]) => null) {
          const { glb, statistics } = previewPayload.parse(value);
          return { glb: writeBytes(glb, ["glb"]), statistics };
        },
        decode(value: unknown) {
          return previewPayload.parse(value);
        },
      },
    },
  ],
} as const;
