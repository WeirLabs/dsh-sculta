export const formats = ["glb", "obj", "stl", "step", "stp", "3mf", "svg", "png"] as const;
export const exportFormats = [...formats, "fbx", "blend"] as const;
export type Format = (typeof exportFormats)[number];
export const maxExportBytes = 32 * 1024 * 1024;
