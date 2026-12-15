import { inflateSync } from "node:zlib";
import { loadSculta } from "sculta-3d";
import { expect, it } from "vitest";
import { z } from "zod";
import { run } from "../src/engine/index.js";
import { formats } from "../src/formats.js";

const history = [{ kind: "eval", code: "base=box(4,2,1)\npin=box(1,1,1,z0=5)", unit: "mm" }] as const;
const signal = new AbortController().signal;
const entry = import.meta.resolve("sculta-3d");

for (const part of [undefined, "base"]) {
  it.each(formats)(`exports ${part ?? "both parts"} as readable %s`, async (format) => {
    const result = await run(entry, { history, command: { kind: "export", format, part } }, signal);
    expect(result.parts).toEqual(["base", "pin"]);
    if (!result.bytes) throw new TypeError("No export returned");
    const data = Buffer.from(result.bytes);
    switch (format) {
      case "glb": {
        expect(data.toString("ascii", 0, 4)).toBe("glTF");
        expect(data.readUInt32LE(4)).toBe(2);
        expect(data.readUInt32LE(8)).toBe(data.length);
        const json = JSON.parse(data.toString("utf8", 20, 20 + data.readUInt32LE(12)));
        const { nodes } = z
          .object({
            nodes: z.array(
              z.object({
                name: z.string().optional(),
                mesh: z.number(),
                translation: z.number().array().optional(),
              }),
            ),
          })
          .parse(json);
        expect(nodes.map((node) => node.name).sort()).toEqual(part ? ["base"] : ["base", "pin"]);
        if (!part) {
          expect(nodes.find((node) => node.name === "pin")?.translation?.[1]).toBeCloseTo(0.0055, 6);
        }
        break;
      }
      case "stl": {
        const count = data.readUInt32LE(80);
        expect(count).toBe(part ? 12 : 24);
        expect(data.length).toBe(84 + 50 * count);
        break;
      }
      case "obj": {
        const text = data.toString();
        const vertices = [...text.matchAll(/^v (.+)$/gm)].map((line) => Number(line[0].split(" ").at(-1)));
        expect(Math.max(...vertices)).toBe(part ? 0.5 : 6);
        expect(text.match(/^f (?:\d+ ){3}\d+$/gm)).toHaveLength(part ? 6 : 12);
        break;
      }
      case "3mf": {
        // Sculta 0.4.7 stores the model XML uncompressed in its ZIP container.
        expect(data.readUInt32LE()).toBe(0x04034b50);
        expect(data.readUInt32LE(data.length - 22)).toBe(0x06054b50);
        const xml = data.toString().match(/<model .*?<\/model>/s)?.[0];
        expect(xml).toContain('unit="millimeter"');
        expect(xml?.match(/<triangle /g)).toHaveLength(part ? 12 : 24);
        expect(xml?.match(/<item /g)).toHaveLength(part ? 1 : 2);
        break;
      }
      case "svg": {
        const svg = data.toString().trim();
        expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
        expect(svg.endsWith("</svg>")).toBe(true);
        expect(svg).toContain(`SIZE: 4.000 x 2.000 x ${part ? "1.000" : "6.500"} mm`);
        break;
      }
      case "stp":
      case "step": {
        const text = data.toString().trim();
        expect(text.startsWith("ISO-10303-21;")).toBe(true);
        expect(text.endsWith("END-ISO-10303-21;")).toBe(true);
        expect(text.match(/MANIFOLD_SOLID_BREP/g)).toHaveLength(part ? 1 : 2);
        break;
      }
      case "png": {
        expect(data.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
        expect(data.readUInt32BE(16)).toBe(512);
        expect(data.subarray(-8, -4).toString()).toBe("IEND");
        const chunks: Buffer[] = [];
        for (let pos = 8; pos < data.length; pos += data.readUInt32BE(pos) + 12) {
          if (data.toString("ascii", pos + 4, pos + 8) === "IDAT")
            chunks.push(data.subarray(pos + 8, pos + 8 + data.readUInt32BE(pos)));
        }
        expect(inflateSync(Buffer.concat(chunks))).toHaveLength(512 * (1 + 512 * 3));
        const session = (await loadSculta()).createSession();
        try {
          session.eval(history[0].code, { strict: true, unit: "mm" });
          const rendered = part ? session.exportBytes("png", { part }) : session.exportSceneBytes("png");
          expect(data.equals(rendered)).toBe(true);
        } finally {
          session.free();
        }
        break;
      }
      default:
        throw new TypeError(format satisfies never);
    }
  });
}
