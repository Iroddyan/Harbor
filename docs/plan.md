# Harbor plan

Work one milestone at a time and keep the testing and approval gates in `AGENTS.md`.

| Milestone | Status |
| --- | --- |
| M0: Skeleton and safety rails | Passed the owner's login and enable/disable tests. |
| M1: Launcher window spike | Passed the owner's tests. |
| M2: Grid and paging | Committed at the owner's request in `b04c1c7`. |
| M3: Sort modes and first-seen store | Pending. |
| M4: Search | Pending. |
| M5: Dock | Pending design note and owner approval before implementation. |
| M6: Overview and Super-key takeover | Pending design note and owner approval before implementation. |
| M7: Polish and measurement | Pending. |

## M2 follow-up: PWA icon shape

- Round Chromium/Brave PWA file icons into squircles using a one-time alpha mask. Recognize PWAs from matching desktop launch arguments and window class, rather than their names.
- Load and scale images asynchronously, reuse the result with the grid, and cancel outstanding work before rebuilding or destroying cells. Keep the original icon if masking cannot be completed; other apps retain their supplied icons.
- Tune the squircle shape in `constants.js`. No shader, recurring animation, or extra icon cache is needed.
- Before accepting the appearance, log out and back in, open Harbor with Ctrl+Alt+H, and inspect several PWA icons. Check paging, launching, repeated open/close, screenshots, and disabling while open. Watch `scripts/logs.sh` for `[Harbor] PWA icon ...` fallback messages.
- Offline checks cover mask pixels, asynchronous failure/cancellation paths, and grid teardown. Native asynchronous decoding was checked separately; rendering and live Shell memory measurements remain untested here.

## M5 requirements to carry into the design

- Study the installed GNOME Shell 50 `dash.js` and `layout.js`, then write `docs/dock-design.md` before implementing the dock. Wait for the owner's reply.
- Keep the dock fixed at the bottom center, reserve space for it, and retain the specified fullscreen behavior.
- Keep the dock visible while Harbor's launcher is open. Opening the launcher must not hide or cover it.
- Once Harbor's dock exists, keep the launcher horizontally centered and position it a little above the dock. Add a tunable gap in `constants.js` during M5; no gap value is chosen yet.
- Keep the current centered launcher placement until the dock is implemented.
- Include launcher placement and dock visibility with the launcher open in the M5 acceptance tests.
