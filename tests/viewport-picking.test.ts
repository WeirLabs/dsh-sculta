import { BoxGeometry, Group, Mesh, MeshBasicMaterial, OrthographicCamera, Vector2 } from "three";
import { expect, it } from "vitest";
import { coordinates, pick } from "../src/client/picking.js";

function stack() {
  const camera = new OrthographicCamera(-2, 2, 2, -2, -5, 10);
  const rear = new Mesh(new BoxGeometry(), new MeshBasicMaterial());
  const front = rear.clone();
  rear.position.z = -3;
  front.position.z = 2;
  const parent = new Group().add(front);
  const helper = rear.clone();
  helper.position.z = 4;
  rear.add(helper);
  new Group().add(rear, parent).updateMatrixWorld();
  const owners = new Map([
    [rear, "rear"],
    [front, "front"],
  ]);
  return { owners, camera, front, parent };
}

it.each([false, true])("picks the nearest visible surface behind the camera plane, wire=%s", (wire) => {
  const { owners, camera, front } = stack();
  front.material.wireframe = wire;
  expect(pick(owners, camera, new Vector2(0.1, 0.07))).toBe("front");
});

it("ignores hidden ancestors and unindexed helper children", () => {
  const { owners, camera, parent } = stack();
  parent.visible = false;
  expect(pick(owners, camera, new Vector2())).toBe("rear");
});

it.each([
  [-1, 5, "rear"],
  [1, 5, "rear"],
  [-1, 2, undefined],
  [4, 10, undefined],
] as const)("limits hits to camera depth %s to %s", (near, far, expected) => {
  const { owners, camera } = stack();
  camera.near = near;
  camera.far = far;
  camera.updateProjectionMatrix();
  expect(pick(owners, camera, new Vector2())).toBe(expected);
});

it("returns blank beside an object", () => {
  const { owners, camera } = stack();
  expect(pick(owners, camera, new Vector2(0.26, 0))).toBeUndefined();
});

it.each([
  [120, 640],
  [960, 240],
])("normalizes CSS coordinates in a %s by %s viewport", (width, height) => {
  const rect = { left: 12, top: 33, width, height };
  const point = coordinates(rect, { clientX: 12 + width * 0.625, clientY: 33 + height * 0.625 });
  const { owners, camera } = stack();
  expect(point).toEqual(new Vector2(0.25, -0.25));
  expect(point && pick(owners, camera, point)).toBe("front");
});

it.each([
  [9, 50],
  [111, 50],
  [50, 19],
  [50, 121],
])("rejects a release outside at %s,%s", (clientX, clientY) => {
  const rect = { left: 10, top: 20, width: 100, height: 100 };
  expect(coordinates(rect, { clientX, clientY })).toBeUndefined();
});
