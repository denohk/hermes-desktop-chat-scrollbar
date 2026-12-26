# Hermes Desktop: Chat Scrollbar & Chats Map

**A plugin for Hermes Agent for Desktop (the Hermes Desktop app).** Two always-visible,
VS Code style scrollbars that the app hides by design:

- **Chat rail** — right edge of the conversation: a real draggable thumb, a tick per
  turn (you / Hermes / system / error), hover preview of the nearest message, click to jump.
- **Chats list rail** — right edge of the middle *Chats* pane: a tick per project in its
  own colour, a tick per chat row with the current chat lit, hover preview, click to jump.
- **Projects & chats map** — the ☰ button at the top of the chat rail opens every project
  and its chats; the current chat is highlighted; click to switch.

- App: **Hermes Agent for Desktop** (Hermes Desktop, Windows / macOS / Linux)
- Kind: desktop-only plugin (`desktop/plugin.js`) — no agent half, no Python, no env vars
- Needs: Hermes Agent `>=1.0.7`

---

## Why you want it

The desktop app draws its scrollbar thumb **transparent** until the pointer is over the
scroller (18 % on hover), so a long conversation — or a long list of projects and chats —
looks like it cannot be scrolled at all. The built-in "timeline" ticks only appear while
you scroll and are 1 px wide.

This plugin puts a permanent rail on the right edge of both scrollers:

| | Chat rail | Chats list rail |
| --- | --- | --- |
| Thumb | always visible, drag, click, arrow keys | same |
| Ticks | one per turn: your question (accent), Hermes' answer (grey), system (faint), error (red) | one per **project** (its own colour) + one per **chat** (current chat lit in the accent) |
| Hover | preview of the message nearest the pointer | preview of the project / chat nearest the pointer |
| Click | jump straight to that point | jump straight to that point |
| **ALL** button | — | expands every project and loads **every** page of chats — no more "Show more" paging |
| **SHRINK** button | — | folds every project back to titles only (the reverse of ALL) |
| **<  >** buttons | — | walk back / forward through the chats you have visited (history survives restarts) |
| **\*** button | — | bookmark (favourite) the chat you are in; bookmarked chats appear at the top of the ☰ map |

Sizing is **adaptive**: rail width, thumb, ticks and the preview card derive from the pane's
own size and the app's root font scale (zoom / UI scale), so one build fits a 13" laptop,
a 4K monitor, a narrow tiled chat pane and a multi-monitor setup (the rail re-measures when
the pane resizes, the window moves to another monitor, or the zoom changes).

![Three steps: the rail with markers, hover preview, the Projects & chats map](docs/how-to-use.gif)

Demo in your language:

| Language | File |
| --- | --- |
| Chinese (Traditional) | [docs/how-to-use.gif](docs/how-to-use.gif) |
| English | [docs/how-to-use.en.gif](docs/how-to-use.en.gif) |
| Chinese (Simplified) | [docs/how-to-use.zh-Hans.gif](docs/how-to-use.zh-Hans.gif) |
| Japanese | [docs/how-to-use.ja.gif](docs/how-to-use.ja.gif) |
| Spanish | [docs/how-to-use.es.gif](docs/how-to-use.es.gif) |
| French | [docs/how-to-use.fr.gif](docs/how-to-use.fr.gif) |
| German | [docs/how-to-use.de.gif](docs/how-to-use.de.gif) |

## The middle Chats pane rail

![Middle Chats pane: coloured tick per project, grey tick per chat, thumb, hover preview](docs/sidebar-rail.png)

Each project gets its own colour (hashed from the project's name, so it stays the same
everywhere). Every chat row under it gets a grey tick; the chat you are reading is lit in
the accent colour. Hover the rail to preview the row nearest the pointer, click to jump.

## Install

### Route 1 — Hermes Market (the normal door)

![Four steps: Hermes Market, the + button, paste the repository, Install](docs/install-4-steps.png)

1. **Open Hermes Market** in the left sidebar.
2. Press the **+** (Install plugin) button.
3. Paste the repository: `denohk/hermes-desktop-chat-scrollbar` — the dialog accepts
   `owner/repo`; review the repository first if you like.
4. Press **Install**. The app clones into
   `<HERMES_HOME>/desktop-plugins/hermes-desktop-chat-scrollbar` and loads it on the spot
   (no restart). Both rails appear immediately.

### Route 2 — paste the folder (no Market)

1. Download or clone this repository.
2. Copy the folder to `<HERMES_HOME>/desktop-plugins/chat-scrollbar/` so that
   `<HERMES_HOME>/desktop-plugins/chat-scrollbar/plugin.js` exists
   (`desktop/plugin.js` from this repo, renamed to `plugin.js`).
3. In Hermes Desktop press **Ctrl+K** and run **Reload desktop plugins** (or restart the app).

`<HERMES_HOME>` is the folder that holds `desktop-plugins/` — normally
`%LOCALAPPDATA%/hermes-usb/hermes` on Windows, `~/.hermes` on macOS/Linux.

### Check it worked

Open a chat longer than the window: a thin rail is visible on the right of the chat with a
thumb and small ticks. In the middle **Chats** list the rail shows coloured ticks — one
colour per project, one tick per chat.

## Turn it on or off

**Ctrl+K** → the plugin's commands:

- `Chat scrollbar rail: on / off`
- `Chats list scrollbar rail: on / off`
- `Scrollbar markers on / off`
- `Open the Projects & chats map`
- `Show all chats in the Chats list` — the ALL button at the bottom of the middle pane rail
- `Collapse all chats in the Chats list` — the SHRINK button beside it
- `Go back to the previous chat` / `Go forward to the next chat` — the < and > buttons
- `Bookmark this chat (favourite)` — the star button

The whole toolbar is one compact row at the bottom-right of the middle pane — back, forward,
star, ALL, SHRINK — evenly spaced and comfortably sized (about 40px tall at 100% UI scale,
scaled with the same adaptive factor as the rails). Bookmark a chat with the star: the button
fills in purple, and the chat appears under **★ Bookmarked chats** at the top of the ☰ map. Click
ALL/SHRINK again while they show `…` to stop early. Bookmarks and visit history live in local
storage (`hermes.plugin.chat-scrollbar.nav.v1`), so they survive restarts; the map panel (☰)
lists bookmarked chats above the project tree.

While the chat rail is on, the app's own faint timeline ticks are hidden (one rail, not
two). The toggles persist per machine.

## Chat rail ticks

Each loaded turn gets a tick: accent for what you asked, grey for what Hermes answered, red
for an error card. Hermes Desktop renders the transcript in pages, so the ticks cover the
turns currently loaded — scrolling up (or *Show earlier messages*) loads older turns and the
rail refills its ticks to match.

## What it touches

- One `style` element with the plugin's own rules (`.hcs-*` classes).
- Its own rail DOM on the chat overlay slot and beside the middle-pane list scroller.
- The session-row `leading` slot: a zero-size `<span data-hcs-row="…">` anchor so the rail
  can place one tick per chat row.
- Two generic attributes on the scrollers it drives (`data-hcs-scroller` to hide the native
  thumb, `data-hcs-rail-active` on the chat surface to hide the built-in timeline ticks).

No core files are edited. No network calls, no telemetry, nothing about your chats is stored
(only the two on/off toggles, in the plugin's own storage).

## Compatibility

Built and verified on Hermes Agent `1.0.7` (Windows). The middle-pane rail picks up both
sidebar shells: the classic sidebar (project containers with `data-sessions-project`) and the
redesigned portal sidebar (rows `.portal-project-row` / `.portal-session-item`, plus the
session-row anchor slot).

## Tests

```bash
node tests/plugin.test.mjs
```

Runs the pure helpers (thumb geometry, mark mapping, project-tree folding), the
`register()` surface and the rendered React tree against stub `react` and
`@hermes/plugin-sdk` packages — no Electron needed.

## License

MIT — see [LICENSE](LICENSE).
