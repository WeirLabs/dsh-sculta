import { EdgesGeometry, LineBasicMaterial, LineSegments, Mesh, MeshBasicMaterial } from "three";

// Markers borrow the surface geometry; only selection creates its own edge buffers.
function marker(owners: ReadonlyMap<Mesh, string>, selected: boolean) {
  const surfaces: Mesh[] = [];
  const outlines: LineSegments[] = [];
  let target: string | undefined;
  let tint: MeshBasicMaterial | undefined;
  let stroke: LineBasicMaterial | undefined;

  function clear() {
    for (const surface of surfaces) surface.removeFromParent();
    for (const line of outlines) {
      line.removeFromParent();
      line.geometry.dispose();
    }
    surfaces.length = outlines.length = 0;
    tint?.dispose();
    stroke?.dispose();
    tint = stroke = target = undefined;
  }

  function show(name: string | undefined, wire: boolean) {
    const opacity = wire ? 1 : selected ? 0.38 : 0.26;
    if (target === name) {
      if (tint) {
        tint.wireframe = wire;
        tint.opacity = opacity;
      }
      return;
    }
    clear();
    if (!name) return;
    target = name;
    tint = new MeshBasicMaterial({
      color: selected ? 0xffab23 : 0x37cfff,
      opacity,
      wireframe: wire,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetUnits: -1,
    });
    if (selected) stroke = new LineBasicMaterial({ color: 0xff9200, transparent: true, depthWrite: false });
    for (const [mesh, owner] of owners) {
      if (owner !== name) continue;
      const surface = new Mesh(mesh.geometry, tint);
      surface.renderOrder = 1;
      mesh.add(surface);
      surfaces.push(surface);
      if (stroke) {
        const line = new LineSegments(new EdgesGeometry(mesh.geometry), stroke);
        line.renderOrder = 2;
        mesh.add(line);
        outlines.push(line);
      }
    }
  }
  return { show, clear };
}

export function highlights(owners: ReadonlyMap<Mesh, string>) {
  const selection = marker(owners, true);
  const hover = marker(owners, false);
  return {
    update(active: string | undefined, hovered: string | undefined, wire: boolean) {
      selection.show(active, wire);
      hover.show(hovered === active ? undefined : hovered, wire);
    },
    dispose() {
      selection.clear();
      hover.clear();
    },
  };
}
