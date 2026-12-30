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

> **Windows SmartScreen / antivirus.** Releases are **not code-signed** (certificate programs require a widely known project), so Windows may warn about an unrecognised app, and an antivirus engine may occasionally produce a false positive on a new binary. Every release is built **only** from this public source by GitHub Actions, with SHA-256 checksums published next to it, so you can verify what you run (see below) or rebuild it yourself.

### Verify your download

```powershell
Get-FileHash .\XoeLauncher_2.1.1_x64-setup.exe -Algorithm SHA256
```

The hash must match the line in `SHA256SUMS.txt` of the same release. If an antivirus flags a release, please open an issue with the exact detection name; never disable your antivirus for this.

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
- Releases are built from this source by [GitHub Actions](.github/workflows/build.yml), with published SHA-256 checksums.

## License

XoeLauncher is free software licensed under the **GNU General Public License v3.0 only** — see [LICENSE](LICENSE). Third-party components: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Copyright © 2026 Eox_VIII
