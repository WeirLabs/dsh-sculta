import { Mesh, type Object3D } from "three";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { z } from "zod";

const metadata = z.object({ nodes: z.array(z.object({ name: z.string().optional().catch(undefined) })) });
const extras = z.object({ sculta_unit: z.enum(["m", "cm", "mm", "um", "in", "ft"]) });

export function ownership({ scene, parser, asset }: GLTF) {
  // Node names, unlike Object3D.name, aren't sanitized, and can't be overwritten by glTF extras.
  const nodes = metadata.parse(parser.json).nodes;
  const unit = extras.safeParse(asset.extras).data?.sculta_unit;
  const reserved = new Set(nodes.map((node) => node.name));
  const parts = new Map<string, Object3D>();
  const names = new Map<string, string>();
  const groups = new Set<string>();
  const ambiguous = new Set<string>();
  const ancestors = new Map<string, readonly string[]>();
  const owners = new Map<Mesh, string>();
  const counts = new Map<string, number>();

  function visit(node: Object3D, parents: readonly string[], owner?: string) {
    const id = parser.associations.get(node)?.nodes;
    const name = id === undefined ? undefined : nodes[id]?.name;
    let path = parents;
    // A new glTF node ends the previous primitive set. Multi-material primitive children
    // have mesh associations but no node id, so they inherit their enclosing node.
    let key = id === undefined ? owner : undefined;
    if (name) {
      key = name;
      let count = counts.get(name) ?? 1;
      if (parts.has(name)) {
        do key = `${name} (${++count})`;
        while (reserved.has(key));
        ambiguous.add(name);
        ambiguous.add(key);
      }
      counts.set(name, count);
      parts.set(key, node);
      names.set(key, name);
      ancestors.set(key, parents);
      groups.add(key);
      path = [...parents, key];
    }
    if (node instanceof Mesh && key) {
      owners.set(node, key);
      groups.delete(key);
    }
    for (const child of node.children) visit(child, path, key);
  }
  visit(scene, []);
  return { unit, parts, names, groups, ambiguous, ancestors, owners };
}
