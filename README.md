![DSH Sculta Studio — solid and wireframe views](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/studio.webp)

# DSH Sculta Studio

**English** · [简体中文](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/README.zh-CN.md) · [Install](#install) · [Workspace](#workspace) · [Export](#export) · [Gallery](#gallery) · [Report an issue](https://github.com/WeirLabs/dsh-sculta-studio/issues)

DSH Sculta Studio is a 3D modeling plugin for DeepSeek Harness. Describe shapes, dimensions and edits in chat and **inspect the interactive 3D preview in the session sidebar**. Each session can hold multiple models, each with its own revision history and export log.

## Install

Requires DeepSeek Harness Desktop `^0.3.0-rc.2`. If you have an earlier local WeirLabs bundle, disable it first. Choose one installation method below.

### Download the bundle from npm

Run this command in a terminal:

```sh
npm pack dsh-sculta-studio@latest
```

npm downloads `dsh-sculta-studio-<version>.tgz` to the current directory. In Desktop, open **Plugins → Add plugin**, enter the absolute path to the archive, confirm the installation and enable **DSH Sculta Studio**.

You can also skip the download and enter `dsh-sculta-studio@latest` directly in **Add plugin**. If the release is not yet available on npm, [build the archive from source](#build-from-source).

### Install with the Desktop command

From the **DeepSeek Harness** menu on macOS or the **Application** menu on Windows, choose **Manage dsh Command… → Install**. Quit Desktop completely, open a new terminal and run:

```sh
dsh plugin --profile desktop add dsh-sculta-studio@latest
```

Reopen Desktop and check that **DSH Sculta Studio** is enabled under **Plugins**. Use the `dsh` command installed by Desktop. The standalone npm CLI cannot manage the `desktop` profile, and `npm install` alone does not register a Desktop plugin.

## Workspace

Open **DSH Sculta Studio** in the session’s right sidebar. Tell the assistant which model to create or edit and specify dimensions and units. The preview updates after each successful edit.

| Task | Controls |
| :--- | :--- |
| Inspect geometry | Drag to orbit and scroll to zoom. Toggle **Grid** or **Wireframe** to inspect the structure. Choose **Fit model** to frame the model. |
| Inspect a part | Hover to see its name, click or tap to select, and double-click to focus. You can also use the keyboard to select a name under **Parts**. Click empty space or press `Esc` in the inspection area to clear the selection. |
| See inside | **Hide** an obstruction or **Isolate** the selected part. **Exit isolation** restores your previous visibility settings. **Show all** also reveals parts you hid manually. |
| Manage models | Use `+` to create a model and switch between tabs. Name the model you want to edit in chat. |
| Explore alternatives | Open **History** to inspect a read-only revision. Choose **Duplicate** to edit a copy without changing the original. |

The inspector shows the displayed revision, X/Y/Z dimensions, vertex and face counts, and watertightness. Faces are counted on the model, not the triangulated preview. If an instance has no independent statistics, those fields show **Unavailable**. You can still focus, hide, or isolate it. Selecting a part does not direct the assistant’s next edit.

## Export

Select a revision and choose **Export**. Pick the whole model or one part, choose a format, then enter a new workspace-relative path such as `model.glb`. Choose **Save new file**. Studio won’t overwrite an existing file.

![Export panel with scope and format selectors](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/export.webp)

| Goal | Format | What to expect |
| :--- | :--- | :--- |
| Share a 3D preview | GLB | A single file with geometry and materials |
| Continue in CAD | STEP / STP | Two extensions for the same format |
| Prepare a print | STL / 3MF | Open the file in your slicer to check scale and orientation |
| Exchange a mesh | OBJ / FBX | OBJ exports geometry without an MTL file. Static FBX requires Blender. |
| Edit modifiers in Blender | BLEND | Rebuild supported operations from the selected revision’s modeling history |
| Share an image | SVG / PNG | A vector drawing or a raster render |

**Entire model includes all parts, even those hidden manually or by isolation.** To export one part, select it under **Include**. Neither the current selection nor the preview camera changes the export.

The eight native formats above work without Blender. For **static FBX** (materials may differ) or **BLEND**, open **Plugins → DSH Sculta Studio**, enter the absolute path to a trusted local Blender executable and choose **Test and save**. Studio doesn’t install Blender. It tests each format separately; retest older FBX settings for BLEND. Reopen **Export**. Each conversion requires your approval, even when requested by the assistant.

### Export a Blender project

1. Choose **BLEND** and a new path such as `mount.blend`. **Analyze .blend export** previews the result without running Blender or writing a file.
2. Check each **Needs baking** reason. Baking keeps the final mesh but removes **all modifiers on that part**. Nothing is preselected. To continue, choose **Allow baking this part** for each affected part, then **Review selection**. If every part is baked, the project is fully static.
3. Check the revision, scope, path and losses before approving **Save new file**. Studio reopens the project to verify it. If it finds another part needs baking, nothing is delivered. Review the updated list, select again and approve a new export.

![Reviewing a mix of editable and baked parts before saving](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/blend-review.webp)

The assistant can request `sculta_export` with `format: "blend"`. `allowBake` lists part IDs, not permission to run Blender. Check the model’s export records for engine and Blender versions, retained modifiers, base meshes and baking reasons. Studio only creates new files in the authorized local workspace (32 MiB maximum); it doesn’t publish remotely.

### Move a hole in Blender 4.5.18 LTS

Select the plate and find the cutter in **Modifiers → Boolean → Difference → Object**. Don’t apply the modifier. In the Outliner, expand **Sculta Controls**, click the eye beside the cutter (`02 cut · Mount` here) and select only that object. In Object Mode, press `G`, then `X` in the viewport, move right and click to confirm. The old hole fills in. Toggle the Boolean’s viewport icon to hide and restore that hole.

| Original plate | After moving the cutter |
| :--- | :--- |
| ![Plate with unapplied Boolean modifiers](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/blend-original.webp) | ![Wireframe cutter and hole moved together](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/blend-moved.webp) |

Supported cases include Booleans, linear and radial arrays, mirrors, selected-edge bevels, shells, solidify, subdivision and revolved profiles. Overlapping copies may not match; remeshing requires baking. This isn’t a lossless CAD round trip or a way to recover operations from GLB. See the [standalone exporter guide (Chinese)](packages/sculta-blender-exporter/README.md) for parameter limits and local CLI (`analyze`, `export`) and Node API (`analyze`, `exportBlend`) examples without DSH.

## Engine versions

Studio installs [Sculta](https://github.com/wrong-nebula/sculta) `0.4.7` as a dependency. Local geometry operations work offline once installed. Checking npm or installing another engine requires a connection. Changing the default under **Sculta engines** keeps existing models on their original engine.

## Gallery

| Orbit 35 · Body and lens barrel | Orbit 35 · Complete assembly |
| :--- | :--- |
| ![Camera body and lens barrel in the sidebar](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-2.webp) | ![Completed camera in the sidebar](https://raw.githubusercontent.com/WeirLabs/dsh-sculta-studio/main/assets/readme/revision-3.webp) |

## Build from source

Use Node.js 22 or later and pnpm. Run the following commands from the [repository](https://github.com/WeirLabs/dsh-sculta-studio) root. To reproduce a published release, first check out its matching `v<version>` tag.

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm test
pnpm pack
```

In Desktop, open **Plugins → Add plugin** and enter the absolute path to the `.tgz` file generated in the repository root.

## License

[GPL-3.0-or-later](https://github.com/WeirLabs/dsh-sculta-studio/blob/main/LICENSE). The package includes the license and third-party notices.
