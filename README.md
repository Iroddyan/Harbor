# Harbor: my notes

This file is for me, not for Codex. Codex reads `AGENTS.md`.

Harbor is one GNOME Shell extension that gives me a centered app launcher (search + paged grid) and a fixed bottom-centered dock, and replaces the stock Overview and Super key.

---

## Locked decisions

- **Name:** Harbor. **UUID:** `harbor@iroddyan` (check FloatDeck's `metadata.json` and match its pattern if different).
- **Launcher:** centered floating window. Search bar on top, Launchpad-style grid below with horizontally scrolling pages and dots.
- **Page order:** two modes, switched by an icon: alphabetical, and recently added. No manual sorting.
- **Page size:** fixed.
- **Opened by:** the Super key, or the launcher icon in the dock.
- **Dock:** fixed, bottom-centered, one state only.
- **No blur** anywhere in Harbor.
- **Switching windows:** I click app icons in the dock.
- **Testing:** the live session, with a relogin to reload.

## Cut list (do not re-add)

Workspace arrows, folders, manual reordering, window overview or thumbnails, blur, multi-monitor, dock autohide or position options, a preferences window, search beyond apps.

If I want something new, it goes in the Parking Lot at the bottom. It does not go into the current milestone.

## Open decisions (fill in before the milestone that needs them)

- [ ] Launcher window size and grid size (starts at about 900x640 and 7x4; tune in `constants.js`)
- [ ] Where the sort-toggle icon sits (next to the search bar by default)
- [ ] Launcher button position in the dock (first slot by default)
- [ ] Dock: reuse the stock `Dash` class or write a smaller one (Codex writes a note in M5, I decide)
- [ ] Dock: do I want drag-to-reorder favorites? (not in the first pass)
- [ ] What happens when I click an app that has several windows (default: cycle through them)

---

## Day 1 setup

1. **The real GNOME 50 shell source is already extracted** to `~/gnome-shell-src` (done 12 Dec 2026). GNOME 50 embeds it in `/usr/lib64/gnome-shell/libshell-18.so`, and `~/find_embedded_gresource.py` pulled it out, so it matches my exact build. Repeat that script after a gnome-shell update to refresh the copy.

   Give Codex a read-only copy inside the project, so its sandbox can't block it, and keep it out of git:

```bash
cd ~/Projects/Harbor
mkdir -p reference
cp -r ~/gnome-shell-src reference/gnome-shell-src
chmod -R a-w reference/gnome-shell-src
echo "reference/" >> .gitignore
ls ~/gnome-shell-src/org/gnome/shell/extensions/
```

   The last line should list `extension.js`. If it doesn't, tell Claude before starting M0.

2. **Create the project:**

```bash
mkdir -p ~/Projects/Harbor && cd ~/Projects/Harbor
git init
```

3. Put `AGENTS.md` and this `README.md` in the folder, and commit them.
4. Make a Codex project pointed at `~/Projects/Harbor`.
5. **Learn the escape route before the first test** (see "If I get locked out" below). Check that Ctrl+Alt+F3 actually gets me to a text console.
6. First prompt to Codex: "Read AGENTS.md fully. Extract and read the GNOME source it points to. Do milestone M0 only, then stop and report."

---

## The loop for every milestone

1. Tell Codex to do **one** milestone, and only that one.
2. Read its report: files changed, how to test, what could lock the session.
3. Log out and back in (the shell caches JS modules, so code changes need a relogin).
4. Run the "Done when" checks for that milestone from `AGENTS.md`.
5. Watch the log while testing: `journalctl --user -f -o cat /usr/bin/gnome-shell` (or run Codex's `scripts/logs.sh`).
6. Commit if it passes. If it fails, paste the log lines to Codex and fix before moving on.

Disabling and re-enabling the extension (`gnome-extensions disable/enable harbor@iroddyan`) is still useful for checking that `disable()` cleans up, but it does not pick up code changes.

### Order and risk

| Milestone | What | Lock-out risk |
|---|---|---|
| M0 | Skeleton, safe-mode switch | Low |
| M1 | Launcher box on a temporary key | **Medium** (modal grab) |
| M2 | Grid and paging | Low |
| M3 | Sort modes, first-seen store | Low |
| M4 | Search | Low |
| M5 | Dock | Low to medium |
| M6 | Super key and Overview takeover | **High** (flag defaults off) |
| M7 | Polish and measuring | Low |

Test M1 and M6 with extra care. Bring those two diffs to Claude for a review before relying on them.

---

## If I get locked out

If keyboard or mouse stop working inside the session, or a login loop starts:

1. Press **Ctrl+Alt+F3**, log in at the text console.
2. Move the extension out of the way (works without any desktop services):

```bash
mv ~/.local/share/gnome-shell/extensions/harbor@iroddyan ~/harbor-parked
```

   If it is a symlink, only the link moves and the project stays safe.
3. End the broken session: `pkill -f 'gnome-shell --mode=user'`, or just reboot.
4. Log back in. The session is stock GNOME again.

**Alternative kill switch** (once M0 is built): `mkdir -p ~/.config/harbor && touch ~/.config/harbor/SAFE_MODE`, then relog. Harbor loads but does nothing. Delete the file to turn it back on.

Do not rely on `gnome-extensions disable` from a text console. It usually cannot reach the session's D-Bus.

---

## Measuring cost

Compare gnome-shell with Harbor off vs on. Log out and in for each run, wait about 5 minutes idle, then:

```bash
PID=$(pgrep -f 'gnome-shell --mode=user')
ps -o rss=,nlwp= -p "$PID"
T=$(getconf CLK_TCK)
a=$(awk '{print $14+$15}' /proc/$PID/stat); sleep 60
b=$(awk '{print $14+$15}' /proc/$PID/stat)
awk "BEGIN{printf \"CPU over 60s: %.2f%%\n\", ($b-$a)/(60*$T)*100}"
```

Baseline from earlier: about 272 MiB RSS with FloatDeck off, about 281 MiB with it on. Record Harbor's numbers here:

| Run | RSS (KB) | Threads | CPU over 60s |
|---|---|---|---|
| Harbor off | | | |
| Harbor on, launcher closed | | | |
| After opening the launcher 20 times | | | |

If RSS climbs on every open, something leaks.

---

## Model and effort guide (Codex)

- **Light or Medium:** CSS, layout constants, sorting, the first-seen store.
- **High:** grid and paging, search, dock contents.
- **Ultra:** M0 safety rails, M1 modal grab, M6 takeover, and every review of a `disable()` path.
- If Terra's output on the risky milestones looks shaky, try Sol at High before spending more effort on Terra.

Note the usage panel before and after the first Ultra task to see what it really costs.

---

## Before I merge anything risky

- [ ] Does `disable()` undo everything `enable()` did?
- [ ] Is the modal grab released on Esc, click outside, launch, disable, and error?
- [ ] Did I log out and in and test, not just disable and enable?
- [ ] Do I know the TTY recovery steps right now?
- [ ] Is the risky behavior behind a flag that defaults to off?

---

## Parking lot

Ideas that are not in scope. Write them here and leave them alone until M7 is done.

-
