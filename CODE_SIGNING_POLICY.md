# Code signing policy

XoeLauncher releases are built **only** from the source code in this public repository, by the GitHub Actions workflow in [`.github/workflows/build.yml`](.github/workflows/build.yml), running on GitHub-hosted runners. The workflow publishes SHA-256 checksums (`SHA256SUMS.txt`) next to every release.

## Current status

Releases are **not yet code-signed**. Free code signing is being requested from the SignPath Foundation. When (and only if) it is approved, this section will read:

> Free code signing provided by [SignPath.io](https://about.signpath.io/), certificate by [SignPath Foundation](https://signpath.org/).

## Planned signing process

- Only artifacts built from this repository by the workflow above are submitted for signing (the launcher executable and the Windows installer). Third-party binaries are never signed.
- Every signing request is **approved manually** by the approver listed below before a signature is applied.
- Product name and version are set in the build and enforced by the signing configuration.

## Team roles

| Role | Member |
| --- | --- |
| Author (owns and maintains the repository) | [@Eox-VIII](https://github.com/Eox-VIII) |
| Reviewer | [@Eox-VIII](https://github.com/Eox-VIII) |
| Approver | [@Eox-VIII](https://github.com/Eox-VIII) |

All team members use multi-factor authentication on GitHub (and on SignPath, once enrolled).

## Privacy

This program will not transfer any information to other networked systems unless specifically requested by the user. See [PRIVACY.md](PRIVACY.md) for the exact list of services the launcher contacts and the data it stores locally.

## Contact

eoxviiiperso@gmail.com — or open an issue on this repository.
