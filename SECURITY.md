# Security policy

## Supported versions
Only the latest release receives security fixes.

## Reporting a vulnerability
Please **do not** open a public issue for security problems. Use GitHub's private reporting ("Security" tab → "Report a vulnerability") or write to eoxviiiperso@gmail.com. Include the version, steps to reproduce and the impact. You can expect an answer within a few days.

## Antivirus false positives
Releases are not code-signed, and new binaries are sometimes flagged by heuristic/cloud detections. If you get one, please open an issue with the exact detection name and file. Releases are built only from this repository by GitHub Actions (see [the workflow](.github/workflows/build.yml)). Never disable your antivirus for this reason: rebuild from source or check the SHA-256 in `SHA256SUMS.txt`.

## How sign-in tokens are protected
Microsoft/Minecraft tokens live only in the Rust backend. On disk they are encrypted with Windows DPAPI (`tokens.dat`), so another Windows user, or a copy of the file on another computer, cannot read them. The interface only handles account identifiers. Limits: malware running as the same Windows user can still ask DPAPI to decrypt them, and Minecraft itself receives the access token as a launch argument (the launcher hides it from its own logs).
