# Geckotouch CMS — source project

Current release target: **1.1.26**.

## Contents
- `server.js` — Node.js server/API.
- `admin.html`, `player.html` — CMS administration interface and Web Player.
- `fonts/` — bundled web fonts and license notices.
- `desktop/` — Windows desktop host source (.NET 8 / WebView2).
- `build.bat`, `installer.iss` — Windows build and installer scripts.
- `optional-patches/` — optional source patches.

## Build prerequisites
- Windows x64
- Node.js 22 LTS
- .NET 8 SDK
- Inno Setup 6 or 7
- Internet access for first-time dependency restore

Run `build.bat` from this directory. The generated installer is written to `dist/`.

## Web Player 1.1.26 change
The player now schedules an initial viewport fit after rendering its zones and recalculates on resize, orientation, fullscreen, and Visual Viewport changes.

## Repository hygiene
Generated binaries and build outputs are excluded by `.gitignore`. Keep release installers and portable EXE files in GitHub Releases or another artifact store, not in the source tree.

## Validation status
This archive is a cleaned source candidate. It has not been built or runtime-tested on Windows; test `/player` in a normal browser window and on target panels before publishing a production release.
