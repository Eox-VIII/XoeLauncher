# Privacy

XoeLauncher has **no telemetry, no analytics, no advertising and no account of its own**. It only talks to the services needed to play Minecraft, and only when you use the matching feature.

## Stored locally

In `%APPDATA%\.xoelauncher`:
- `config.json`: settings and the accounts you added (name, UUID, skin URL). It contains **no** sign-in token.
- `tokens.dat`: your Microsoft/Minecraft sign-in tokens, encrypted with Windows DPAPI (bound to your Windows user account on this computer). They are kept in the launcher's backend only and are never exposed to the user interface. Deleting this file simply signs you out.
- Instances, skins, caches, default options, screenshots' index (screenshots stay in each instance's folder).

Game files use the standard `.minecraft` folder and each instance's game folder.

## Network connections

| Purpose | Hosts |
| --- | --- |
| Microsoft / Xbox / Minecraft sign-in, profile, skins, capes | `login.microsoftonline.com`, `user.auth.xboxlive.com`, `xsts.auth.xboxlive.com`, `api.minecraftservices.com` |
| Game versions, Java runtime, libraries, assets | `piston-meta.mojang.com`, `libraries.minecraft.net`, `resources.download.minecraft.net` |
| Minecraft news | `launchercontent.mojang.com`, `www.minecraft.net` |
| Mod loaders | `meta.fabricmc.net`, `maven.fabricmc.net`, `meta.quiltmc.org`, `maven.minecraftforge.net`, `files.minecraftforge.net`, `maven.neoforged.net` |
| Modrinth browser and downloads | `api.modrinth.com`, `cdn.modrinth.com`, `cdn-raw.modrinth.com`; modpack files may also come from `github.com`, `raw.githubusercontent.com`, `gitlab.com` |

Project descriptions on Modrinth are written by their authors and may display images hosted elsewhere; links open in your default browser only when you click them. The interface font is bundled with the launcher (no Google Fonts request).

The launcher sends the data these services require (for example your sign-in tokens to Microsoft/Mojang, a standard `User-Agent` to Modrinth) and nothing else. No data is sent to the author of XoeLauncher.

## Changes to your system

The Windows installer installs per user (no administrator rights), adds a Start Menu shortcut and an uninstall entry. The launcher does not start with Windows and does not modify the registry beyond the installer's uninstall entry. Uninstall it from *Settings → Apps*.
