![DSH Sculta Studio — the Orbit 35 camera in solid and wireframe, composited from two sidebar views](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/studio.webp)

# DSH Sculta Studio

**English** · [简体中文](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/README.zh-CN.md) · [Install](#install) · [Export](#export) · [Report an issue](https://github.com/WeirLabs/dsh-sculta-studio/issues)

Describe a part in DeepSeek Harness. **Watch the model take shape in the session sidebar** as you refine it in chat. Drag to orbit, scroll to zoom, or switch to wireframe to inspect the geometry. Each successful edit updates the preview.

## From camera body to finished model

These two screenshots show the same **Orbit 35** model in the Chinese-language sidebar. The cover combines solid and wireframe views; the screenshots below show the actual controls.

| Revision 2 · Body and lens barrel | Revision 3 · Optics and controls |
| :--- | :--- |
| ![Orbit 35 at revision 2 with seven parts, in read-only history mode](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-2.webp) | ![Orbit 35 at revision 3 with 18 parts, including a lens, viewfinder and shutter button](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-3.webp) |
| **7 parts.** Browse an earlier revision without changing the latest model. | **18 parts.** Open **Parts** to hide the grip or focus on the lens. |

Want to try a different lens? Open **History**, select revision 2, then choose **Duplicate**. You can edit the copy in a separate model tab while keeping revision 3 intact.

## Install

Requires DeepSeek Harness `^0.3.0-rc.2` and Node.js 22 or later. If you have an earlier local WeirLabs build, disable it before enabling Studio.

1. In DSH, open **Plugins → Add plugin**.
2. For the npm release, enter `dsh-sculta-studio@0.2.2`. For a local build, select the `.tgz` produced by [building from source](#build-from-source).
3. Enable **DSH Sculta Studio** and open it in the session’s right sidebar.

## Try it in chat

Start with the camera body, then add details in a second message. These prompts are a starting point, not a script for an exact replica.

> Create a model called Orbit 35 in Sculta. Make a blue 116 × 38 × 61 mm camera body with rounded vertical edges, a silver top plate and a black grip. Name each part separately.

> Add a black lens barrel to the front with an orange ring and dark blue glass. Put a viewfinder and a red shutter button on top. Keep the original body dimensions.

Use **Reset view** to frame the assembly. If you have multiple models in the session, name the one you want to edit in your next message.

## Export

Choose **Export** on the revision you want to save. Select the entire model or one named part, then choose a format and a new path relative to the workspace, such as `orbit-35.glb`.

![Export panel for Orbit 35 revision 3 with the entire model and GLB selected](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/export.webp)

| Goal | Format | What to expect |
| :--- | :--- | :--- |
| Share a 3D preview | GLB | A single file with geometry and materials |
| Continue in CAD | STEP / STP | Two extensions for the same format |
| Prepare a print | STL / 3MF | Open the file in your slicer to check scale and orientation |
| Exchange a mesh | OBJ / FBX | OBJ exports geometry without an MTL file. Static FBX requires Blender. |
| Share an image | SVG / PNG | A vector drawing or a raster render |

**Visibility is not an export filter.** Hiding a part or rotating the preview does not change the export. Use **Scope** to export just the lens. Studio won’t overwrite an existing file.

For **static FBX**, open **Plugins → DSH Sculta Studio**, enter the absolute path to a trusted local Blender executable and verify it. Reopen Export and approve Blender for that export. Other formats do not require Blender.

## Engine versions

Studio installs [Sculta](https://github.com/wrong-nebula/sculta) `0.4.7` as a dependency. Local geometry operations work offline once installed. Checking npm or installing another engine requires a connection. Changing the default under **Sculta engines** keeps existing models on their original engine.

## Build from source

Use Node.js 22 or later and pnpm. For an npm release, check out the matching tag (`v<version>`) in [WeirLabs/dsh-sculta-studio](https://github.com/WeirLabs/dsh-sculta-studio). From the repository root, run:

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm test
pnpm pack
```

## License

[GPL-3.0-or-later](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/LICENSE). The package includes the license and third-party notices.
