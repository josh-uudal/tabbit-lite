# Tabbit Lite

A small browser extension that puts open tabs away in named, coloured groups and opens them again later.

**Website and live demo:** https://josh-uudal.github.io/tabbit-lite/

It's the simple version of [Tabbit](https://josh-uudal.github.io/tabbit/): one list, no deadlines, reminders, notes or previews, and no access to the pages you visit. Want those? [Get Tabbit](https://josh-uudal.github.io/tabbit/) instead.

## Install

Tabbit Lite isn't in a web store, so you load it from a folder.

1. [Download the latest tabbit-lite.zip](https://github.com/josh-uudal/tabbit-lite/releases/latest/download/tabbit-lite.zip) and unzip it into a folder you'll keep. The browser loads Tabbit Lite from that folder, so don't delete it.
2. Open your browser's extensions page: `chrome://extensions`, `brave://extensions` or `opera://extensions`.
3. Turn on **Developer mode**.
4. Click **Load unpacked** and choose the `tabbit-lite` folder, the one with `manifest.json` in it.

To save and reopen local files such as PDFs, open Tabbit Lite's **Details** on the extensions page and turn on **Allow access to file URLs**.

## Use

- **New group** lists the tabs in this window. Name the group, untick what you want to keep open, and save. The saved tabs close.
- **Click a tab** to open it. It stays in the group until you remove it. Ctrl or middle click opens it in the background.
- **The ⋯ button** on a group adds this tab, opens all, renames, recolours, moves or deletes.
- **Drag** a group or a tab to move it, also into another group. From the keyboard, use Alt + Up or Down.
- **Settings** has the theme, backups, and whether the toolbar button opens the popup or the side panel. Opera GX has no side panel for extensions, so there it's always the popup.

## Coming from Tabbit

In Tabbit's settings choose **Export**, then in Tabbit Lite's settings choose **Import**. Deadlines, notes and tags are left out. Finished tabs and archived groups come in as ordinary ones. You can keep both extensions installed; they don't share their lists.

## What it can access

| Permission | Why |
|---|---|
| `tabs` | List the tabs you can save, and close and open them |
| `storage` | Keep your groups on your computer |
| `favicon` | Show site icons from the browser's own copy |
| `sidePanel` | Show the list in the side panel |
| `contextMenus` | Add "Open side panel" to the icon's right-click menu |

It makes no network requests. Nothing leaves your computer unless you export a backup.

## Development

Plain JavaScript with no build step. After a change, reload the extension on the extensions page.

```
node --test test/store.test.mjs    # saving, undo and backup
node test/smoke.mjs                # clicks through the real extension in a headless browser
```

The second one uses Brave by default. Set `BROWSER` to the path of another Chromium browser to change that.

## Releases

Each push to `main` publishes one [GitHub release](https://github.com/josh-uudal/tabbit-lite/releases).
The ZIP contains the extension at the final commit. The notes list the commits in the push.
The source manifest sets the major and minor version. The Release workflow uses its run
number as the patch version in the ZIP and tag. Retry a failed run in GitHub Actions.
The workflow replaces the manual `scripts/release.py` tagging step.

## License

MIT. See [LICENSE](./LICENSE).
