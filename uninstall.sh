#!/bin/bash
# Removes the extension and gives Win+V back to the notification list.
# Pinned entries stay in ~/.local/share/winv-clipboard; delete that folder if unwanted.
set -euo pipefail
gnome-extensions disable winv-clipboard@local || true
gnome-extensions uninstall winv-clipboard@local
gsettings reset org.gnome.shell.keybindings toggle-message-tray
echo "Uninstalled."
