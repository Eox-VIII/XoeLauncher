# XoeLauncher

A custom, lightweight **Minecraft: Java Edition launcher** for Windows, built with [Tauri](https://tauri.app/) (Rust backend, framework-less TypeScript frontend).

> XoeLauncher is an unofficial, community project. It is **not affiliated with, endorsed by, or associated with Mojang Studios, Microsoft or Modrinth**. "Minecraft" is a trademark of Mojang Studios. You need your own copy of the game to play online.

## Features

- Microsoft accounts (device-code sign-in) and offline accounts, skin management with a 3D preview, capes.
- Instances with their own game folder, RAM and JVM settings; Vanilla, Fabric, Quilt, Forge and NeoForge.
- Built-in [Modrinth](https://modrinth.com/) browser: mods, resource packs, data packs, shaders, modpacks (`.mrpack`) with dependency handling.
- Minecraft news (official patch notes), screenshot gallery, live game console.
- Default options applied to every new instance (RAM, `options.txt`, mod config, hotbar).

## Download

Get the latest installer from the [Releases](../../releases) page and compare its SHA-256 with `SHA256SUMS.txt`.

> **Windows SmartScreen / antivirus.** Releases are currently **not code-signed**, so Windows may warn about an unrecognised app, and some antivirus engines may produce false positives on new, unsigned binaries. See [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md). You can always rebuild the installer yourself from this source code (see below) and compare behaviour.

## Build from source

Requirements: [Node.js](https://nodejs.org/) 20.19+ or 22.12+, [Rust](https://rustup.rs/) 1.95+, the Microsoft C++ Build Tools and WebView2 (see the [Tauri prerequisites](https://tauri.app/start/prerequisites/)).

```sh
npm ci
npm run tauri dev                       # development
npm run tauri build -- --bundles nsis   # Windows installer
```

Build from a short path (for example `C:\dev\XoeLauncher`) to avoid the Windows 260-character path limit. Output: `src-tauri/target/release/bundle/nsis/`.

## Where data is stored

Launcher data lives in `%APPDATA%\.xoelauncher` (settings, accounts, instances, cache). Game files use the usual `.minecraft` folder; each instance has its own game directory. See [PRIVACY.md](PRIVACY.md).

## Security and privacy

- Vulnerability reports: see [SECURITY.md](SECURITY.md).
- What the launcher connects to and stores: [PRIVACY.md](PRIVACY.md).
- How releases are built and signed: [CODE_SIGNING_POLICY.md](CODE_SIGNING_POLICY.md).

## License

XoeLauncher is free software licensed under the **GNU General Public License v3.0 only** — see [LICENSE](LICENSE). Third-party components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Copyright © 2026 Eox_VIII
