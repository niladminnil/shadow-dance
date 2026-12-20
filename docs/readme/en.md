# Shadow Dance

[简体中文](../../README.md) · **English** · [日本語](ja.md) · [Русский](ru.md) · [Deutsch](de.md)

**Shadow Dance v0.8.5** is a free, open-source editor for 2D skeletal animation. Rig layered art, paint directly on sprite slices and cut a scene with multiple characters. Bring in Spine exchange files or automate edits with the CLI, headless API and MCP.

[Try Snowpost online](https://niladminnil.github.io/shadow-dance/) · [Windows x64 portable](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Windows-x64.zip) · [Editable examples](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Shadow-Dance-v0.8.5-Examples.zip) · [Checksums](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/SHA256SUMS.txt)

[![The Paper Courier waves outside a snow-covered post office, with sparks trailing from the glove](../images/snowpost-085.png)](https://niladminnil.github.io/shadow-dance/)

**Try Snowpost.** Move the pointer to turn the courier’s head and bend the scarf. Hold in the upper half to wave. Release, then hold in the lower half to walk. The offline page runs in Edge or Chrome with WebGL 2. Open `Snowpost-085.ossa.json` in the editor to change the scarf on the `ribbon` slot or adjust the snowfall.

[Download the project](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Snowpost-085.ossa.json) · [Offline HTML](https://github.com/niladminnil/shadow-dance/releases/download/v0.8.5/Snowpost-085.html) · [Release notes](https://github.com/niladminnil/shadow-dance/releases/tag/v0.8.5) · [Guide in Chinese](../rd/RELEASE-085.md)

## What’s new in v0.8.5

- **Rig and animate.** Press **G** to paint or smooth weights and lock vertices across selected meshes. Undo the entire stroke in one step. Click **∿** beside a keyed property to jump to its nearest key on the curve.
- **Transfer motion.** Preview optional world-space rotation and foot stabilization on a different rig. Compare the measured error before saving a new clip. These corrections use sampling and exclude rigs with dynamic physics.
- **Build a scene.** Overlap two clips to crossfade, combine characters in a shot and drive a 4 × 4 deformation grid with two inputs and nine key shapes. Add up to eight rules per particle emitter.
- **Review a revision.** Compare two projects at the same frame, inspect changed tracks and pin notes to a bone. Export up to 360 rendered frames per offline review page and import feedback as JSON. The content fingerprint checks the revision only. **Interactive HTML includes the editable project.** Use the review page when sharing frames alone.
- **Check delivery.** Inspect a project against a target Spine version, locate issues and undo individual repairs. Preview Python proposals before accepting them into the editor’s undo history. CLI, MCP and Python share `workflow.run` for frame checks and bounded parameter searches.

Save a new `.ossa.json` copy before editing clips, deformations or review notes. Older editors may discard these additions when saving.

## Windows portable build

1. Download and fully extract `Shadow-Dance-v0.8.5-Windows-x64.zip`.
2. Double-click `Shadow Dance.exe`. Keep the three WebView2 DLLs beside it. The editor runs on Windows 10 or 11 x64 and requires the Microsoft Edge WebView2 Runtime.
3. Drag assets into the window or open a template from the File menu. Use the globe button in the top bar to change the interface language. The desktop app remembers your selection.

The archive includes `animcli.exe`. Headless rendering uses the local installation of Microsoft Edge.

## Draw your own particle

The example archive includes Snowpost and the particle artwork from v0.8.4.

1. Open **File → Starlight Courier · Particles and trails**, choose `walk` and press **Alt+4**. Select the emitter you want to change.
2. Open **Particle art**. Drop an image into the library or select **Draw new**. For a quick test, draw a small white star on a transparent canvas and click **Save texture**. You can also select a project image and choose **Edit a copy**.
3. Select **Particle texture** or **Trail texture**, enable **Keep original colors** for particles if desired, then click **Use artwork**. Preview the animation, click **Save emitter** and press **Ctrl+S** to save the project.

![The particle art library with local drawings and project images](../images/particle-art-084.png)

[Image import](../rd/PARTICLE-FORMATS-084.md) accepts PNG, JPEG, WebP, GIF, BMP, AVIF, ICO, TGA, static SVG and compatible 8-bit PSD composites. Animated files contribute the first frame. The maximum size is 2048 px per side and 32 MiB per file, or 2 MiB for SVG.

Your library stays on this device. You can export a PNG, delete local artwork or hide built-in presets. Saved projects retain their own copies. A preset may need its image reassigned after deletion.

![Painting a new particle on transparent layers](../images/particle-paint-084.png)

Under **Theme**, choose **Atelier** for a vertical tool rail and stacked panels or **Aurora** for floating tools and softly shaded groups. The painting, particle and composition editors follow the theme. Classic dark remains available.

Use **Alt+1** through **Alt+5** for Rig, Animate, Paint, FX and Compose. Press **Ctrl+K** to find a command or bone. Drag a panel title to float it, double-click to dock it, or open the separate preview window.

![Atelier workspace with its vertical tool rail and right-hand panels](../images/atelier-084.png)

Choose Ring & kite or Round cone in Bone appearance. Saved skins keep their original outline. [Python](../rd/PYTHON-084.md) · [Zipzi](../rd/ZIPZI-084.md)

![Ring & kite / Round cone](../images/bones-084.png)

## Animation workflow

Open **Starlight Courier · Particles and trails** from the File menu. Scrub `walk` to about 0.48 seconds to see sparks at the courier’s feet and a glint on the antenna. Switch to `wave` for falling petals.

- Tapered bones have a rounded base and a dark pivot. The selected bone turns gold. Adjust thickness and opacity in **Bone appearance**, or Ctrl-click to cycle through overlapping bones.
- Save a whole pose, a branch, or one bone in the **Pose library**. Mirror the pose or blend it into another animation before writing keyframes.
- Attach an emitter to a bone or place it in world space. For a burst on every footfall, set the continuous rate to zero and trigger the burst with the `step` event.
- **Binding and paint.** Check automatic bone axes, outlines and mesh weights on layered PSD artwork. Combine skins and paint the active slice in character view with layers, masks and alpha lock.
- **Motion.** Retarget between characters, simplify keys and build an editable sequence with **Direct motion**. Try `nod, wave, pause 0.5s, bow`. The parser uses a limited English and Chinese vocabulary. Video tracking and English speech alignment require optional local tools. You can also import phoneme timings.
- **Effects.** Drag the emitter’s origin, angle and spread on the canvas. Key the emission rate and trail width, then shape individual particles with life curves, gradients, noise and floor collisions. Use the mixer and camera shots to finish the scene.
- **Rig and animate.** Edit bones, slots, skins, meshes, weights, IK, and keyframes. View the timeline in seconds or frames and adjust preview playback speed independently.
- **Paint on individual slices.** Lock a slice and touch it up with the pressure-sensitive brush, eraser, eyedropper, and color palette. Import Photoshop `.abr` sampled brush tips and `.aco` color swatches. Rotate the painting view as needed and reset it when you finish.
- **Export from one project.** Save transparent PNGs, PNG sequences, GIFs, sprite sheets, or layered PSDs with reskinning data. Export animations to Spine, Spriter SCML, or Don’t Starve Together.
- **Explore editable examples.** Open Paper Courier or Tide Lantern from the File menu. Both have editable bones, atlases, animations, and the source files used to generate them. [Template license](../../samples/LICENSE.md)

## Choose a game export

**Unity and Godot 4 runtime rigs** support skin changes, mesh weights, clip blending, events and live particles and trails. Supported IK, transform constraints and springs run in the game. Some combinations fall back to sampling. Check `shadow-dance.runtime.json` before integrating a rig.

Native packages now carry custom particle and trail textures. Supported cubic paths and sliders run in real time. Advanced blending, collisions and some constraints can differ from the editor. Choose baked frames for a fixed visual result, or export just rig data and textures for your own compatible player.

Enable `auto_transitions` and call `set_input` in Godot, or enable `autoTransitions` and call `SetInput` in Unity. Automatic transitions are off by default. You can require any or all conditions to hold for a set time. Unity uses these inputs for transitions. Bone drivers follow the exported motion.

**Test coverage.** Godot 4.5.1 was tested with rendered frames. Standalone C# tests covered the solver and texture data for Unity. **Unity Editor import, components, shader compilation and rendering remain unverified.** Run `Verify-UnityRig.ps1` for rigs or `Verify-Unity.ps1` for baked frames.

## Import and conversion

Convert Don’t Starve Together animation packages and Spriter SCML projects to and from the common Spine exchange format of JSON, `.atlas`, and texture images. You can also open a Spriter `.scml` project with its textures and compile it directly into a game animation ZIP.

| Format | Support |
| --- | --- |
| Spine | Import JSON and supported `.skel` data from Spine 3.8–4.3 with atlases and textures. Export JSON for 3.8.75, 4.2.0 or 4.3.0, or binary [SKEL](../rd/SKEL.md) packages for supported 4.2 and 4.3 features. Direct `.spine` editing is unavailable. |
| Spriter / DragonBones | Import and export Spriter SCML and DragonBones JSON. SCML supports character maps and can bake meshes into sprites. |
| Live2D Cubism | Import and export `motion3.json` and `exp3.json` parameter data. Model preview and baking require the model assets and a compatible Cubism Core for Web supplied separately. |
| Don’t Starve Together | Import animation ZIPs and unencrypted DYN files. Add `anim.bin`, `build.bin`, and `.tex` files in batches to complete a split package. Edit the available assets and animations, switch between available builds, and compile a game animation ZIP containing `anim.bin`, `build.bin`, and `atlas-*.tex`. |
| Vector and raster assets | Drag SVG, PNG, JPEG, WebP, GIF, or layered PSD files into the editor. Some AI and PDF vector content is supported. Compatible CDR files can be imported whole or split by object. |
| Flash / Animate | Import bitmap instances and keyframes from FLA/XFL. Extract embedded bitmaps from some SWF files. |

Native `.ossa.json` projects can store animations and textures together. Conversion fidelity depends on the format version and which object types the formats share. [Formats and coordinate conventions (Chinese)](../FORMATS.md)

Use Ctrl+S for a single `.ossa.json` file or Ctrl+Alt+S for incremental saves. Keep the `objects` folder with its `.ossadir.json` index. Interactive HTML exports include the source project and textures.

## Interface languages

| Language | Application name |
| --- | --- |
| 简体中文 | 影舞 |
| English | Shadow Dance |
| 日本語 | 影の舞 |
| Русский | Танец теней |
| Deutsch | Schattentanz |

CLI help is available in all five languages. Run `animcli.exe --help --lang en` for English.

## MCP and the headless API

Use scripts to open and inspect projects, edit bones and keyframes, batch commands, and render PNGs. The headless host exposes a token-authenticated HTTP/JSON API at `/v1` on the local machine. The MCP server uses stdio and offers tools such as `ossa_open_project`, `ossa_render`, and `ossa_batch`.

In your MCP client, set `command` to the path to the extracted `animcli.exe` and pass `mcp` as its only argument. You can grant access to project directories outside the workspace as needed. [MCP setup and API examples (Chinese)](../MCP.md)

Run this example from the source directory.

```powershell
New-Item -ItemType Directory -Force exports | Out-Null
node cli/animcli.mjs server start --app . --allow-write exports
node cli/animcli.mjs project open samples/paper-robot/paper-robot.json
node cli/animcli.mjs render frame --anim idle --time 0.4 --out exports/paper-robot-idle.png
node cli/animcli.mjs server stop
```

## Run or build from source

With Node.js 22 or later, run `node serve.mjs . 8730` in the repository root, then open the [local editor](http://127.0.0.1:8730/) in a browser with WebGL2 support.

Building the Windows portable package requires x64 Node.js and its license file, the .NET Framework C# compiler, and the WebView2 SDK. Packages are written to `dist/` by default. [Build parameters](../../pack/README.txt)

```powershell
powershell -ExecutionPolicy Bypass -File pack/fetch-webview2.ps1
powershell -ExecutionPolicy Bypass -File pack/build.ps1
powershell -ExecutionPolicy Bypass -File pack/build-cli.ps1
```

## License

Shadow Dance source and the bundled player code are licensed under [GPL-3.0-only](../../LICENSE). The [distribution guide](../rd/RUNTIME-DISTRIBUTION-085.md) describes the code, notices and data in each export. The data-only package omits player code and shaders. No proprietary embedding exception is included.

[CC0 1.0](../../samples/LICENSE.md) covers the original `paper-robot` and `tide-lantern` templates. Snowpost uses the Paper Courier artwork and rig. Third-party assets and engines carry their own terms. The Windows archive includes the Node.js and WebView2 licenses and notices.
