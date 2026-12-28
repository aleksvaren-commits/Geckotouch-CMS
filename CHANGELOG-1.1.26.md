# Geckotouch CMS 1.1.26 — source candidate

## Changes
- Fixed initial Web Player viewport fitting: `fit()` is now scheduled after the screen zones are rendered.
- Refit is scheduled on window resize, orientation changes, fullscreen changes, and Visual Viewport resize/scroll.
- Added `.gitignore` rules for generated Windows builds, dependency folders, logs, and the generated Node SEA blob.

## Important
- This is a source archive prepared from the user-supplied `EXE(4).zip`.
- `dist/`, `desktop/bin/`, `desktop/obj/`, `desktop/publish/`, `node_modules/`, `sea-prep.blob`, and `build.log` are intentionally omitted because they are generated outputs/dependencies.
- The EXE files are not required to maintain or build the source project; they remain in the original archive for distribution/reference.
- The source metadata in the supplied archive is inconsistent (README says 0.8.5; `server.js` header says 1.1.0). The project release line 1.1.26 is recorded here as the agreed release target; embedded metadata should be reconciled before packaging a production installer.
- Not yet compiled or runtime-tested on Windows. The Web Player script syntax and patch placement still need automated verification and browser/device testing.
