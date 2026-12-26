# Win+V Clipboard

Windows 11 style clipboard history for Ubuntu 24.04 (GNOME 46), as a GNOME Shell extension.

<img src="docs/screenshot.png" width="790" alt="The clipboard panel open over a text editor, listing a link, an image, a message and a pinned address">

- **Win+V** opens the history at the mouse pointer. Click an entry, or use ↑/↓ and Enter, to paste it.
- Text and images are recorded, including screenshots.
- Each entry has delete and pin buttons. **Clear all** removes everything that isn't pinned.
- Esc, Win+V again, or a click outside closes it. Delete removes the selected entry.
- There is no limit on the number of entries. Unpinned ones last until you log out, pinned ones stay. Copies that password managers mark as secret are skipped.
- The notification list, which used Win+V before, is on **Win+M**.

## Install / remove

    ./install.sh      # then log out and back in
    ./uninstall.sh

## Settings

    S="gsettings --schemadir $HOME/.local/share/gnome-shell/extensions/winv-clipboard@local/schemas"
    $S set org.gnome.shell.extensions.winv-clipboard max-items 50          # default 0, no limit
    $S set org.gnome.shell.extensions.winv-clipboard max-item-mb 32        # default 16
    $S set org.gnome.shell.extensions.winv-clipboard toggle-clipboard "['<Super>c']"

## Limits

- Rich text is pasted as plain text. Copied files are recorded as their paths.
- Pinned entries are stored unencrypted in `~/.local/share/winv-clipboard`, and unpinned images in
  `~/.cache/winv-clipboard` until your next login. Only you can read them. Unpinned text stays in memory.

## Tests

    gjs -m tests/store.test.js       # history logic
    tests/e2e/run.sh ui              # full run in a separate headless GNOME Shell
    tests/e2e/run.sh stress          # many quick copies

## License

[MIT](LICENSE)
