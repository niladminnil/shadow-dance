# Shadow Dance

[简体中文](../../README.md) · **English** · [日本語](ja.md) · [Русский](ru.md) · [Deutsch](de.md)

Shadow Dance is a free, open-source 2D skeletal animation editor and an alternative to Spine. Open existing projects, paint directly on sprite slices, and automate repetitive work with the CLI, headless API, or MCP.

[Download the Windows x64 portable build](https://github.com/niladminnil/shadow-dance/releases/download/v0.3.15/Shadow-Dance-v0.3.15-Windows-x64.zip) · [Read the v0.3.15 release notes](https://github.com/niladminnil/shadow-dance/releases/tag/v0.3.15#english)

![Shadow Dance previewing the Paper Courier animation with bones, slots, and the timeline visible](../ui.png)

## Animation workflow

- **Rig and animate.** Edit bones, slots, skins, meshes, weights, IK, and keyframes. View the timeline in seconds or frames and adjust preview playback speed independently.
- **Paint on individual slices.** Lock a slice and touch it up with the pressure-sensitive brush, eraser, eyedropper, and color palette. Import Photoshop `.abr` sampled brush tips and `.aco` color swatches. Rotate the painting view as needed and reset it when you finish.
- **Export from one project.** Save transparent PNGs, PNG sequences, GIFs, sprite sheets, or layered PSDs with reskinning data. Export animations to Spine, Spriter SCML, or Don’t Starve Together.
- **Explore editable examples.** Open Paper Courier or Tide Lantern from the File menu. Both have editable bones, atlases, animations, and the source files used to generate them. [Template license](../../samples/LICENSE.md)

## Import and conversion

Convert Don’t Starve Together animation packages and Spriter SCML projects to and from the common Spine exchange format of JSON, `.atlas`, and texture images. You can also open a Spriter `.scml` project with its textures and compile it directly into a game animation ZIP.

| Format | Support |
| --- | --- |
| Spine | Import 3.8 and 4.x JSON or supported `.skel` files with their atlas and textures. Export 3.8.75 or 4.2.0 JSON with atlas and textures. |
| Spriter / DragonBones | Import Spriter SCML and DragonBones JSON. Export SCML, with the option to bake meshes into sprites. |
| Don’t Starve Together | Import animation ZIPs and unencrypted DYN files. Add `anim.bin`, `build.bin`, and `.tex` files in batches to complete a split package. Edit the available assets and animations, switch between available builds, and compile a game animation ZIP containing `anim.bin`, `build.bin`, and `atlas-*.tex`. |
| Vector and raster assets | Drag SVG, PNG, JPEG, WebP, GIF, or layered PSD files into the editor. Some AI and PDF vector content is supported. Compatible CDR files can be imported whole or split by object. |
| Flash / Animate | Import bitmap instances and keyframes from FLA/XFL. Extract embedded bitmaps from some SWF files. |

Native `.ossa.json` projects can store animations and textures together. Conversion fidelity depends on the format version and which object types the formats share. [Formats and coordinate conventions (Chinese)](../FORMATS.md)

## Windows portable build

1. Download and fully extract `Shadow-Dance-v0.3.15-Windows-x64.zip`.
2. Double-click `Shadow Dance.exe`. Keep the three WebView2 DLLs beside it. The editor runs on Windows 10 or 11 x64 and requires the Microsoft Edge WebView2 Runtime.
3. Drag assets into the window or open a template from the File menu. Use the globe button in the top bar to change the interface language. The desktop app remembers your selection.

The archive includes `animcli.exe`. Headless rendering uses the local installation of Microsoft Edge.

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

Shadow Dance source code is licensed under [GPL-3.0-only](../../LICENSE). The original animation templates are released under [CC0 1.0](../../samples/LICENSE.md). The Windows package includes the Node.js and WebView2 license and notice files.
