# Building Topo

A release is the offline zip (the website's files), the desktop app (Tauri 2, with topo-server built in as
its sidecar) for Linux, macOS and Windows, and topo-monitor (the monitor with no screen, `desktop/monitor`)
for Linux and Windows. `.forgejo/workflows/release.yml` builds the zip, the x86-64 Linux app, x86-64
topo-monitor and both Mac apps on Carino's machines into the tag's Forgejo release. Windows (x64 and Arm64)
and Arm64 Linux are built on GitHub by `.github/workflows/builds.yml`, into the GitHub release, once the tag
is published there.

## Release files

| Platform | Architecture | Files | Built on | Job |
|---|---|---|---|---|
| Any | Any | `Topo-<v>-offline.zip` | Beelink (`docker`, the runner's default image, node:22-bookworm) | `zip` |
| Linux | x86-64 | `Topo_<v>_amd64.deb`, `Topo-<v>-1.x86_64.rpm`, `Topo_<v>_amd64.AppImage` | Beelink (`docker`, ubuntu:22.04) | `linux-x64` |
| Linux | x86-64 | `topo-monitor-<v>-linux-amd64.tar.gz`, `topo-monitor-<v>-1.x86_64.rpm`, `topo-monitor_<v>_amd64.deb` | Beelink (`docker`, ubuntu:22.04) | `monitor-x64` |
| macOS | Arm64 | `Topo_<v>_aarch64.dmg`, `Topo_aarch64.app.tar.gz` | Mac (`macos`, rustup stable, Go from server/go.mod, Tauri CLI 2.12.4) | `macos` |
| macOS | x86-64 | `Topo_<v>_x64.dmg`, `Topo_x64.app.tar.gz` | Mac (`macos`, cross-built for x86_64-apple-darwin) | `macos` |
| Windows | x86-64 | `Topo_<v>_x64-setup.exe`, `topo-monitor-<v>-windows-x64.zip` | GitHub (published release, windows-latest) | `builds.yml` on GitHub |
| Windows | Arm64 | `Topo_<v>_arm64-setup.exe`, `topo-monitor-<v>-windows-arm64.zip` | GitHub (published release, windows-latest, cross-built for aarch64-pc-windows-msvc) | `builds.yml` on GitHub |
| Linux | Arm64 | `Topo_<v>_arm64.deb`, `Topo-<v>-1.aarch64.rpm`, `Topo_<v>_aarch64.AppImage`, `topo-monitor-<v>-linux-arm64.tar.gz`, `topo-monitor-<v>-1.aarch64.rpm`, `topo-monitor_<v>_arm64.deb` | GitHub (published release, ubuntu-22.04-arm) | `builds.yml` on GitHub |

Each Forgejo job attaches `SHA256SUMS-<job>.sig` (its files' hashes, signed with Carino's build key).

Testing builds of main (nightly when main has new commits, or `git/ci run Topo release.yml` with no tag) are
Forgejo pre-releases `testing-<date>.<run>` with version `<newest tag's version>+testing.<date>.<run>`
(`26.11.0+testing.20261127.12`, in the file names too). They have only the Forgejo files above: no Windows
and no Arm64 Linux, which GitHub builds from published tags only.

## Release a version

Versions are year.month.patch with no leading zeros (`v26.11.0` is the first release of November 2026, the
next one that month `v26.11.1`); a tag `v26.11.0` builds 26.11.0. The patch must be at most 65535 (an MSI's
limit).

```bash
git tag v26.11.0 && git push origin v26.11.0     # on Forgejo: starts release.yml
git/ci run Topo release.yml tag=v26.11.0         # rebuild an existing tag's files (git/ci is in carino/beelink)
git/ci run Topo release.yml tag=v26.11.0 platforms=x64   # only the x64 half (or arm64; default all)
git/ci runs Topo                                 # the runs, with links
```

- `release.yml` takes the tag through `workflow_dispatch` (input `tag`, plus `platforms`: `all`, `x64` or
  `arm64`). It never makes a v* tag: run with no tag, it makes a testing build of main.
  `platforms=arm64` skips `linux-x64` and `monitor-x64` and builds only the Apple silicon Mac app.
- A re-run replaces the files it attached before (same name).
- The `macos` job waits while the Mac's runner is offline; the other files are attached already.
- Nothing goes to GitHub from release.yml. To publish: Forgejo, Actions, `publish`, Run workflow on `main`
  with `release` set to the tag (`.forgejo/workflows/publish.yml`; from a shell,
  `git/ci run Topo publish.yml main release=v26.11.0`). It pushes the tag to GitHub and creates or updates the
  GitHub release with the Forgejo release's name, notes and files. The tag reaching GitHub starts
  `.github/workflows/builds.yml`, which adds the Windows and Arm64 Linux files to the same release.
  `builds.yml` can be rerun from GitHub's Actions page (Run workflow, `tag` required, `platforms`).
- Publishing with `release` empty pushes `main` only (the website: GitHub Pages serves `main`).

## Build by hand

Builds meant for others come from Forgejo's runners (and GitHub for Windows and Arm64 Linux) only. These
commands build the same files on your own computer to test. Prerequisites, as the workflows pin them:

- Node 22 (the stage, version and icon scripts and the Tauri CLI)
- Rust stable from rustup (the crates say `rust-version = "1.90"`)
- Go at `server/go.mod`'s version (1.26.0), for the built-in server
- Tauri CLI 2.12.4 (`npm install -g @tauri-apps/cli@2.12.4`, or `npx @tauri-apps/cli@2.12.4`)

The README's "Dependencies per platform" lists the install commands per system.

The steps every desktop build shares (run from the repo root):

```bash
./desktop/stage.sh desktop/dist --desktop
(cd desktop && tauri icon ../logo.svg -o src-tauri/icons)
# The Mac's Dock icon (the workflows do this on every platform; only macOS uses it):
(cd desktop && tauri icon icon-macos.svg -o /tmp/mac-icons && cp /tmp/mac-icons/icon.icns src-tauri/icons/icon.icns)
node desktop/set-version.mjs 26.11.0     # writes the version into tauri.conf.json: don't commit that change
```

`node tests/stage-check.mjs` checks the stage script.

### Linux (x86-64)

The app. The workflow builds in ubuntu:22.04 (the lowest glibc) with these packages:
`build-essential file libwebkit2gtk-4.1-dev libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev
patchelf`, plus `rpm cpio libxml2-utils` for the package check.

```bash
./desktop/sidecar.sh                     # topo-server for this machine's target, into desktop/src-tauri/binaries
cd desktop && APPIMAGE_EXTRACT_AND_RUN=1 tauri build
cd .. && b=desktop/src-tauri/target/release/bundle
tests/desktop-packages.sh "$(ls $b/rpm/*.rpm | head -1)" "$(ls $b/deb/*.deb | head -1)"
```

Output: `desktop/src-tauri/target/release/bundle/{deb,rpm,appimage}/`. `APPIMAGE_EXTRACT_AND_RUN=1` is only
needed without FUSE (as in the CI container).

The offline zip (needs `zip`):

```bash
./desktop/stage.sh desktop/out/Topo-26.11.0
cp desktop/zip-README.txt desktop/out/Topo-26.11.0/README.txt
(cd desktop/out && zip -r -9 -X Topo-26.11.0-offline.zip Topo-26.11.0)
```

topo-monitor (needs `build-essential rpm cpio binutils`; packed on the architecture it was built on):

```bash
cd desktop/monitor
make test CARGOFLAGS=-j4
make packages-test VERSION=26.11.0 ARCH=amd64 CARGOFLAGS=-j4
```

Output: `desktop/monitor/dist/`. The Makefile's default `CARGOFLAGS` is `--offline -j4`; pass `-j4` the first
time so the crates are fetched.

### Linux (Arm64)

Built natively on GitHub (`ubuntu-22.04-arm`): an Arm AppImage can't be cross-built. On an Arm64 Linux
machine, the same commands as for x86-64, with `make packages-test VERSION=26.11.0 ARCH=arm64 CARGOFLAGS=-j4`
for topo-monitor.

### Windows

Built natively on Windows (GitHub's `windows-latest`), not cross-built. Needs Rust (MSVC), Microsoft's C++
Build Tools, Go, Node 22 and Git Bash for the shell scripts (check out with `core.autocrlf false`); the Arm64
build also needs LLVM's clang (`C:\Program Files\LLVM\bin` first on PATH, for ring). In Git Bash, after the
shared steps:

```bash
./desktop/sidecar.sh                                  # x64; for Arm64: ./desktop/sidecar.sh aarch64-pc-windows-msvc
cd desktop && tauri build                             # Arm64: tauri build --target aarch64-pc-windows-msvc
```

Output: `desktop/src-tauri/target/release/bundle/nsis/*-setup.exe` (Arm64:
`desktop/src-tauri/target/aarch64-pc-windows-msvc/release/bundle/nsis/`). The x64 installer's server option is
tested with `pwsh -File tests/desktop-installer-windows.ps1 -Setup <setup.exe>`.

topo-monitor, from `desktop/monitor`:

```bash
TOPO_MONITOR_VERSION=26.11.0 cargo build --release -j4    # Arm64: add --target aarch64-pc-windows-msvc
pwsh ./packaging/build-windows.ps1 -Version 26.11.0 -Arch x64 -Exe target/release/topo-monitor.exe
```

Output: `desktop/monitor/dist/topo-monitor-<v>-windows-<arch>.zip`.

### macOS

On an Apple silicon Mac, which builds both apps. Rust from rustup (Homebrew's `rust` has no Intel standard
library) with both targets, Go at `server/go.mod`'s version, Node and the Tauri CLI 2.12.4:

```bash
rustup target add aarch64-apple-darwin x86_64-apple-darwin
# after the shared steps, per target (aarch64-apple-darwin, x86_64-apple-darwin):
t=aarch64-apple-darwin
./desktop/sidecar.sh "$t"
(cd desktop && CI=true tauri build --target "$t")
b=desktop/src-tauri/target/$t/release/bundle
COPYFILE_DISABLE=1 tar -czf Topo_aarch64.app.tar.gz -C "$b/macos" Topo.app    # Topo_x64.app.tar.gz for Intel
```

Output: `desktop/src-tauri/target/<target>/release/bundle/dmg/Topo_<v>_<aarch64|x64>.dmg` and
`bundle/macos/Topo.app`. `CI=true` skips the dmg's Finder window layout, which needs a logged-in Finder. The
workflow checks every binary in the app with `lipo -archs`.

## Notes

- Unsigned: no signing secrets exist. The Mac app is signed ad hoc (`signingIdentity: "-"` in
  `desktop/src-tauri/tauri.conf.json`, minimum macOS 11.3); SmartScreen warns on Windows.
- Windows builds only the NSIS `-setup.exe` (`desktop/src-tauri/tauri.windows.conf.json`), with WebView2's
  offline installer inside; the README's mention of a `.msi` is out of date.
- `tauri-build` refuses to compile until `desktop/src-tauri/binaries/topo-desktop-server-<triple>` exists:
  run `desktop/sidecar.sh` for the same target before `tauri build`.
- The icons are generated from `logo.svg` and never committed; `cargo check` needs them too.
- The Linux x86-64 `.rpm` and `.deb` are checked with `tests/desktop-packages.sh` in the workflow; the Windows
  x64 installer's server service is run only on GitHub (no machine here can).
- GitHub-only: the Windows and Arm64 Linux builds (`.github/workflows/builds.yml`).
- topo-server's own binaries and container (`server/Makefile`, `server/Containerfile`) are not part of the
  release.
