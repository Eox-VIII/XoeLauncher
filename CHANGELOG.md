# Changelog

## 2.1.1
- Fix: skin and cape textures were blocked by the new Content-Security-Policy (Mojang texture URLs are now allowed and upgraded to https).
- Fix: a partial or outdated settings save could erase stored sessions; tokens are now only removed when an account is deleted.
- Build: compatible with Vite 8; GitHub Actions updated.

## 2.1.0
- Modrinth browser and installer (mods, packs, shaders, modpacks), `.mrpack` import.
- News tab (official patch notes), screenshot gallery, home-screen background image.
- Default options in the style of Minecraft's options menu, default hotbar copy.
- Unified dropdowns, custom tooltips, single instance + tray icon.
- New "About" page in Settings (version, author, license, privacy, third-party components).
- The instance icon catalogue was removed: instance icons now come from an image file chosen by the user.
- Default skins are no longer bundled: they are read from Mojang's official client jar (cached locally).
- The interface font is now bundled instead of loaded from Google Fonts.
- Security hardening: every download is verified (SHA-1/size) before use, archive extraction is protected against path traversal, sensitive commands are restricted, strict Content-Security-Policy.
- Sign-in tokens are now encrypted on disk (Windows DPAPI), removed from `config.json` (automatic migration) and never sent to the user interface.
- Repository/licensing preparation.

## 2.0.0
- First stable release: Microsoft and offline accounts, skins and capes, instances with Fabric/Quilt/Forge/NeoForge, Java runtime management, console, default options, import from the previous launcher.
