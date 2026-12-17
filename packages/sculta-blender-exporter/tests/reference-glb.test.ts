import { expect, it } from "vitest";
import { references } from "../src/reference/index.js";

const doc = {
  asset: { version: "2.0", extras: { sculta_unit: "cm", sculta_version: "1.2.3", sculta_yup: true } },
  scene: 0,
  scenes: [{ nodes: [1] }],
  nodes: [
    { name: "a", mesh: 0, translation: [1, 2, 3] },
    { name: "parent", children: [0], matrix: [2, 0, 0, 0, 0, 3, 0, 0, 0, 0, 4, 0, 5, 6, 7, 1] },
  ],
  meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1 }] }],
  buffers: [{ byteLength: 51 }],
  bufferViews: [
    { buffer: 0, byteLength: 48, byteStride: 16 },
    { buffer: 0, byteOffset: 48, byteLength: 3 },
  ],
  accessors: [
    { bufferView: 0, type: "VEC3", count: 3, componentType: 5126, byteOffset: 4 },
    { bufferView: 1, type: "SCALAR", count: 3, componentType: 5121 },
  ],
};
function pack(metadata: object) {
  const json = JSON.stringify(metadata);
  const padded = json.padEnd(Math.ceil(json.length / 4) * 4);
  const header = Buffer.alloc(20);
  header.write("glTF");
  header.writeUInt32LE(2, 4);
  header.writeUInt32LE(20 + padded.length + 8 + 52, 8);
  header.writeUInt32LE(padded.length, 12);
  header.write("JSON", 16);
  const bin = Buffer.alloc(8 + 52);
  bin.writeUInt32LE(52);
  bin.write("BIN", 4);
  bin.writeFloatLE(1, 8 + 20);
  bin.writeFloatLE(1, 8 + 40);
  bin.set([0, 1, 2], 8 + 48);
  return Buffer.concat([header, Buffer.from(padded), bin]);
}
it("composes child TRS below a parent matrix before conversion, honoring strided positions", () => {
  const data = pack(doc);
  const result = references(data);
  expect(result).toEqual({
    unit: "cm",
    version: "1.2.3",
    parts: [
      {
        name: "a",
        node: 0,
        groups: ["parent"],
        mesh: {
          vertices: [
            [700, -1900, 1200],
            [900, -1900, 1200],
            [700, -1900, 1500],
          ],
          faces: [[0, 1, 2]],
        },
      },
    ],
  });
});
it.each([
  ["external buffer", { buffers: [{ byteLength: 51, uri: "file:///outside.bin" }] }],
  ["external image", { images: [{ uri: "https://example.invalid/test.png" }] }],
  ["missing version", { asset: { version: "2.0", extras: { sculta_unit: "cm", sculta_yup: true } } }],
  ["cycle", { nodes: [{ name: "a", children: [1], mesh: 0 }, doc.nodes[1]] }],
  ["multiple parents", { scenes: [{ nodes: [0, 1] }] }],
  ["out of bounds accessor", { accessors: [{ ...doc.accessors[0], count: 4 }, doc.accessors[1]] }],
  ["bad node index", { scenes: [{ nodes: [100] }] }],
  ["absent mesh", { meshes: [] }],
  ["short buffer", { buffers: [{ byteLength: 49 }] }],
] as const)("rejects invalid metadata: %s", (_, patch) => {
  const bytes = pack({ ...doc, ...patch });
  expect(() => references(bytes)).toThrow(expect.objectContaining({ code: "REPLAY" }));
});
it.each(["truncated", "magic", "index", "NaN", "collapsed"] as const)(
  "rejects corrupt binary: %s",
  (kind) => {
    const bytes = pack(doc);
    if (kind === "magic") bytes[0] = 0;
    if (kind === "index") bytes[bytes.length - 2] = 3;
    if (kind === "collapsed") bytes[bytes.length - 2] = 0;
    if (kind === "NaN") bytes.writeFloatLE(Number.NaN, bytes.length - 48);
    const input = kind === "truncated" ? bytes.subarray(0, 25) : bytes;
    expect(() => references(input)).toThrow(expect.objectContaining({ code: "REPLAY" }));
  },
);
