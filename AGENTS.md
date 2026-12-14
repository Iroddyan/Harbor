# AGENTS.md: Harbor

Instructions for Codex. Read this whole file before changing anything, and re-read the relevant milestone before starting it.

The owner is Iroddyan. He dislikes assumptions: **if the spec is ambiguous or an API behaves differently than expected, stop and ask. Do not guess and do not invent API names.**

---

## 1. What Harbor is

Harbor is a GNOME Shell extension for one user (personal use, not published). It replaces the stock Overview, app grid and Super-key behavior with two things:

1. A centered floating **app launcher** window: search bar on top, a Launchpad-style paged app grid below it.
2. A fixed, bottom-centered **dock**: favorites, running apps, and a button that opens the launcher.

Harbor runs next to another of his extensions, FloatDeck (top bar, calendar, notifications, quick settings). Harbor must not touch any of those components.

## 2. Environment

- Fedora 44, GNOME Shell 50.0, Mutter on Wayland. `metadata.json` targets `"50"` only.
- Hardware: Dell OptiPlex 9020, Core i5-4590, 8 GB RAM, Intel HD 4600 (shares system RAM). One monitor, 1920x1080. Performance matters; see section 7.
- Language: plain JavaScript (GJS) as ES modules. No build step, no npm, no dependencies, no TypeScript.
- Extension UUID: `harbor@iroddyan` (use the owner's UUID if he tells you a different one).
- Project folder: `~/Projects/Harbor`. It is installed by symlinking into `~/.local/share/gnome-shell/extensions/<uuid>`.
- The extension runs **inside the gnome-shell process**. A bug can freeze or lock the owner's live session. Treat every line accordingly.

## 3. Hard rules (safety first)

1. **Never leave a modal grab held.** Release it on every exit path: Esc, click outside, app launch, `disable()`, and every exception. Wrap anything that takes a grab in try/catch/finally.
2. **`disable()` must undo everything `enable()` did.** That means destroying actors, disconnecting every signal, removing every `GLib` source (timeouts, idles), removing chrome, restoring anything patched, and nulling references. Nothing created in a constructor or at module top level.
3. **Safe-mode kill switch.** If the file `~/.config/harbor/SAFE_MODE` exists, `enable()` must return immediately and do nothing. Implement this in M0 before anything else.
4. **Risky takeovers ship disabled.** Anything that changes stock shell behavior (Overview suppression, Super-key hook) is gated by a GSettings boolean that defaults to `false`.
5. **Never monkey-patch stock shell code without storing the original and restoring it in `disable()`.**
6. **Never import Gtk, Gdk or Adw** in code that runs in the shell process.
7. **No blocking calls on the main loop.** No synchronous subprocess spawns, no sync file I/O in hot paths.
8. **Do not restart or kill gnome-shell** and do not run commands that change the owner's desktop settings, except the symlink and schema compile in `scripts/install.sh`. The owner reloads by logging out and in.
9. **Do not write outside the project folder**, apart from the install symlink and Harbor's own settings and data.
10. **No copying from other extensions** (especially Dash to Dock). Adapting code from GNOME Shell's own source is fine. Harbor is `GPL-2.0-or-later`.

## 4. Source of truth: read GNOME 50's real shell code

Shell JS is private API and changes between releases. Do not write against remembered APIs. The owner has already extracted the shell's JavaScript from his installed build. It was embedded in `/usr/lib64/gnome-shell/libshell-18.so` (152 files), so it matches his exact GNOME Shell 50.0.

- Read-only reference copy: `reference/gnome-shell-src/` inside this project (git-ignored).
- Original location: `~/gnome-shell-src/`.
- Do not modify these files, and do not commit them.
- Do not try to extract anything yourself. GNOME 50 does not ship the shell UI as a standalone `.gresource`, so extraction commands that assume one will fail.

Files you will need (paths under `reference/gnome-shell-src/org/gnome/shell/`):

- `ui/main.js`: `Main.layoutManager`, `Main.pushModal` / `Main.popModal`, `Main.overview`, `Main.sessionMode`
- `ui/overview.js`: how the Overview opens, closes, and handles the overlay (Super) key
- `ui/appDisplay.js`: the stock app grid, `AppIcon`, app search provider, activation behavior
- `ui/dash.js`: stock dash (for the dock milestone)
- `ui/appFavorites.js`: favorites
- `ui/layout.js`: `addChrome`, struts, fullscreen tracking
- `ui/search.js`, `ui/modalDialog.js`: search and modal patterns
- `extensions/extension.js`: the `Extension` base class

Rules:
- If you are unsure an API exists in GNOME 50, grep the extracted source. If it is not there, say so. Do not invent it.
- `main.js` documents `Main.pushModal(actor, params = {})` as returning a `Clutter.Grab`, and `Main.popModal(grab)` takes that grab. Read both function bodies in `main.js` before using them, including what happens when `pushModal` fails to get the grab.

## 5. Project layout

```
Harbor/
  AGENTS.md
  README.md                       (owner's notes; do not edit)
  metadata.json
  extension.js                    lifecycle only: enable/disable, wiring
  constants.js                    ALL tunable numbers (sizes, grid, timings)
  stylesheet.css
  schemas/org.gnome.shell.extensions.harbor.gschema.xml
  launcher/
    launcher.js                   window, open/close, input, modal grab
    appGrid.js                    pages, cells, paging, dots
    searchEntry.js
  model/
    appModel.js                   installed apps, filtering, sorting
    firstSeen.js                  first-seen store for "recently added"
  dock/                           (milestone M5 only)
  takeover/                       (milestone M6 only)
  reference/gnome-shell-src/      read-only GNOME 50 shell JS (git-ignored)
  scripts/
    install.sh                    symlink + compile schemas
    logs.sh                       follow gnome-shell journal, filtered for [Harbor]
  docs/
```

One concern per file. `extension.js` stays thin. Keep functions small. Log with `console.log('[Harbor] ...')` and keep hot paths quiet.

## 6. Product spec

### 6.1 Launcher window

- A floating window **centered on the screen**, fixed size defined in `constants.js` (start around 900x640 and let the owner tune it). Starting in M5, when Harbor's dock is present, keep the launcher horizontally centered and place it a little above the dock; define the gap in `constants.js`.
- **Top:** search entry, centered. **Beside it:** a small icon button that toggles the sort mode.
- **Below:** the app grid, a viewport of fixed **columns x rows** per page (start at 7x4, tunable). Pages sit side by side and move horizontally.
- **Bottom:** page dots. Dots are clickable. Hide them when there is only one page.
- Style: solid translucent dark background with rounded corners. **No blur, no shaders, no backdrop effects.** Default font (Cantarell). Dark theme only.
- Open/close animation: opacity and a small translation or scale, 150 ms or less, using simple actor easing. Nothing continuous.

### 6.2 Grid and paging

- Apps come from the installed-app list, filtered to what the stock shell would show (desktop entries with `NoDisplay`/`Hidden`/`OnlyShowIn` handled; use `app.get_app_info().should_show()` or whatever the stock code does).
- **No folders. No manual reordering. No drag and drop.**
- Page changes: mouse wheel over the grid (debounced), click a dot, and Left/Right arrow keys.
- Keyboard focus moves through icons with arrow keys. Moving past the last column or first column flips the page.
- Click or Enter on an icon launches the app the way stock `AppIcon.activate` does, then closes the launcher.
- The page count is computed from the app count. Rebuild when the installed-app list changes (`installed-changed` on `Shell.AppSystem`), including while the launcher is open.
- **Build the grid once, lazily, and reuse it.** Do not rebuild on every open.

### 6.3 Sort modes

Two modes, switched by the icon button, persisted in GSettings (`sort-mode`: `alphabetical` | `recent`):

- **Alphabetical:** locale-aware comparison of display names (not raw string order).
- **Recently added:** newest first, using the first-seen store below. Ties and baseline apps sort alphabetically.

**First-seen store** (GNOME does not record install dates, and `.desktop` mtimes are unreliable):
- Keep a map of app ID to timestamp in GSettings (`first-seen`, type `a{sx}`).
- On first ever run, record every currently installed app with timestamp `0` (the baseline). Do not invent dates for them.
- On every later startup and on `installed-changed`, diff the installed list against the map: stamp new app IDs with the current time and prune IDs that no longer exist.
- Known limit: an app installed while the shell was not running is stamped when first noticed. That is accepted.

### 6.4 Search (apps only, v1)

- The entry is focused when the launcher opens. Typing filters immediately.
- Matching: look at how `AppSearchProvider` in `appDisplay.js` searches installed apps and reuse that approach.
- While a query is non-empty, show matches in the same grid area, ranked by relevance, single page, no dots. First result is selected by default. **Enter launches the selected result.**
- **Esc:** first press clears the query if there is one, otherwise closes the launcher.
- Out of scope for v1: files, calculator, settings, or any D-Bus search provider.

### 6.5 Opening and closing

- Opens from: a temporary dev keybinding (M1), the dock's launcher button (M5), and the Super key (M6).
- Closes on: Esc, click outside the window, launching an app, pressing the open shortcut again, and `disable()`.
- While open, the launcher holds a modal grab so typing goes to the search entry.

### 6.6 Dock (milestone M5)

- **Fixed, bottom-centered.** No autohide, no intellihide, no position options.
- Keep the dock visible while the launcher is open, with the launcher a little above it. Opening the launcher must not hide or cover the dock.
- Register it as shell chrome so maximized windows sit above it and fullscreen windows hide it (`Main.layoutManager.addChrome` with struts and fullscreen tracking; verify the option names in `layout.js`).
- Contents: a launcher button (opens Harbor's launcher), then the user's favorites, then a separator, then running apps that are not favorites. Running apps show an indicator dot.
- Click behavior: not running means launch it; one window means focus it; several windows means cycle through them.
- Right-click menu: app actions, new window, pin/unpin, quit. Keep it simple.
- Study `dash.js` first and write a short design note in `docs/dock-design.md` on whether to reuse the stock `Dash` class or write a smaller dock. **Wait for the owner's reply before implementing.**
- No drag-to-reorder in the first pass. Ask before adding it.
- The owner currently runs Dash to Dock. Harbor does not need to disable it, but they conflict, so the owner turns it off when testing the dock.

### 6.7 Overview and Super-key takeover (milestone M6)

- Goal: the stock Overview never opens (including at login), and the Super key toggles Harbor's launcher.
- First write `docs/takeover-design.md`: how the Overview is started and how the overlay key is handled in `overview.js` and `main.js`, and the minimum patch that stops them. Include how `disable()` restores the original behavior. **Wait for the owner's reply before implementing.**
- Gate it behind the `take-over-super` setting (default `false`).
- Workspaces, window thumbnails and gestures from the stock Overview are intentionally dropped. The owner does not use them.

## 7. Performance rules

- Target machine is weak (HD 4600, 8 GB). Keep animations to short transform/opacity easing.
- No continuous animation, no polling timers, no per-frame JavaScript.
- Do not keep large icon caches alive when the launcher is closed beyond what the shell already keeps.
- Do not rebuild the grid unless the app list changed.
- Keep signal handlers to a minimum, and disconnect them all in `disable()`.

## 8. Explicit non-goals (do not build, do not suggest in code)

Blur or glassmorphism; workspace switcher UI; folders; manual ordering or drag-and-drop in the grid; window overview or thumbnails; multi-monitor support; dock autohide, intellihide, or position options; a preferences window (`prefs.js`); search providers beyond apps; light theme; telemetry; any network access.

## 9. Milestones

Work **one milestone at a time**. When a milestone is done, **stop** and report in this format, then wait for the owner to test and reply:

1. Files changed
2. How to test it (exact steps, including whether a relogin is needed)
3. What to look for in the logs
4. What could go wrong or lock the session, and how it is guarded

### M0: Skeleton and safety rails
- `metadata.json` (uuid, name "Harbor", `shell-version: ["50"]`), `extension.js` with empty `enable()`/`disable()`, schema, `scripts/install.sh`, `scripts/logs.sh`.
- Safe-mode kill switch (rule 3).
- **Done when:** after one relogin the extension shows as enabled with no errors; disabling and enabling it repeatedly via `gnome-extensions` leaves no leaked objects or errors in the log.

### M1: Launcher window spike (temporary keybinding, no Super hook)
- Dev keybinding (default `<Control><Alt>h`, stored in the schema) toggles an empty centered box with a focused text entry.
- Modal grab, Esc, click outside, and the toggle key all close it. Grab is released on every path.
- **Done when:** typing works immediately on open, closing always restores normal keyboard and mouse input, and `disable()` while open is clean.

### M2: Grid and paging
- Section 6.1 and 6.2. Alphabetical order only at this stage.
- **Done when:** all apps appear across pages, wheel, dots and arrow keys change pages, launching works, and installed-app changes update the grid.

### M3: Sort modes and first-seen store
- Section 6.3.
- **Done when:** the toggle switches order, the mode survives a relogin, and a newly installed app appears first in Recent mode.

### M4: Search
- Section 6.4.
- **Done when:** typing filters instantly, Enter launches the top hit, Esc clears and then closes.

### M5: Dock
- Section 6.6. Design note first, then implementation.
- **Done when:** the dock is fixed bottom-centered, reserves space, hides for fullscreen, favorites and running apps work, click behavior matches the spec, and the launcher button opens the launcher a little above the dock while the dock remains visible.

### M6: Overview and Super-key takeover
- Section 6.7. Design note first, then implementation behind the flag.
- **Done when:** with the flag on, Super toggles the launcher, the stock Overview never opens, and with the flag off or the extension disabled everything is stock again.

### M7: Polish and measurement
- Remove dead code and debug logging, review every `disable()` path, and write `docs/known-issues.md`.

## 10. Working agreement

- Small diffs. Do not refactor files outside the current milestone.
- Do not start the next milestone until the owner confirms the current one passed a real login test.
- When you finish a task, say plainly what you did not test. You cannot test inside the live shell.
- If a requirement conflicts with a rule in section 3, the rule wins. Tell the owner about the conflict.
