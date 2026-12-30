# Third-party notices

XoeLauncher is licensed under GPL-3.0-only (see [LICENSE](LICENSE)). It includes or links the following third-party components, each under its own license (all compatible with GPL-3.0). Full license texts are available in each project's repository and in the `node_modules` / Cargo registry sources used to build.

## Bundled code and assets

| Component | License | Notes |
| --- | --- | --- |
| Loader / platform icons (`src/modrinth/loaderIcons.ts`) | GPL-3.0 | SVG icons from [modrinth/code](https://github.com/modrinth/code) (`packages/assets`). © Modrinth contributors. |
| [Oxanium](https://github.com/sevmeyer/oxanium) font (via `@fontsource/oxanium`) | SIL OFL 1.1 | © Severin Meyer. Bundled with the launcher (no request to Google Fonts). |

## JavaScript dependencies

| Package | License |
| --- | --- |
| [marked](https://github.com/markedjs/marked) | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | MPL-2.0 OR Apache-2.0 |
| [skinview3d](https://github.com/bs-community/skinview3d) | MIT |
| [@tauri-apps/api](https://github.com/tauri-apps/tauri), [@tauri-apps/plugin-dialog](https://github.com/tauri-apps/plugins-workspace) | MIT OR Apache-2.0 |
| Build tools: Vite (MIT), TypeScript (Apache-2.0), Tauri CLI (MIT OR Apache-2.0) | — |

## Rust dependencies (direct)

tauri, tauri-build, tauri-plugin-dialog, tauri-plugin-single-instance (Apache-2.0 OR MIT) · serde, serde_json, reqwest, ureq, base64, dirs, sha1, sha2, windows-sys (MIT OR Apache-2.0) · tokio, open, zip (MIT) · md5 (Apache-2.0/MIT). Transitive dependencies are listed in [`src-tauri/Cargo.lock`](src-tauri/Cargo.lock) and keep their own licenses.

## Trademarks and game content

Minecraft is a trademark of Mojang Studios. Modrinth, Fabric, Quilt, Forge and NeoForge are names of their respective owners and are used only to describe compatibility. XoeLauncher does not contain or redistribute Minecraft game files, textures or skins: they are downloaded from Mojang's servers on the user's machine.
