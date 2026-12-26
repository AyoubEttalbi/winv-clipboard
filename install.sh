#!/bin/bash
# Installs Win+V Clipboard for the current user. Safe to run again to update.
set -euo pipefail
cd "$(dirname "$0")"
uuid=winv-clipboard@local
dest="$HOME/.local/share/gnome-shell/extensions/$uuid"

mkdir -p "$dest"
cp -r extension/. "$dest/"
glib-compile-schemas --strict "$dest/schemas"

# Win+V opens the notification list by default. Free it; Win+M still does that.
/usr/bin/python3 - "$uuid" <<'PY'
import sys
from gi.repository import Gio
keys = Gio.Settings.new("org.gnome.shell.keybindings")
tray = [k for k in keys.get_strv("toggle-message-tray") if k.lower() != "<super>v"]
keys.set_strv("toggle-message-tray", tray or ["<Super>m"])
shell = Gio.Settings.new("org.gnome.shell")
enabled = shell.get_strv("enabled-extensions")
if sys.argv[1] not in enabled:
    shell.set_strv("enabled-extensions", enabled + [sys.argv[1]])
Gio.Settings.sync()
PY
echo "Installed. Log out and back in, then press Win+V."
