#!/bin/bash
# Runs the extension in a separate headless GNOME Shell. Your desktop is not touched.
# Usage: run.sh [ui|stress|keyless|control]. The parts are independent and can run in parallel.
# Results and screenshots go to a new temporary folder, printed at the end.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out=$(mktemp -d -t winv-e2e-XXXXXX)
sandbox="$out/sandbox"
mkdir -p "$sandbox"/{config,cache,data/gnome-shell/extensions}
mkdir -m 700 "$sandbox/run"
cp -r "$here/../../extension" "$sandbox/data/gnome-shell/extensions/winv-clipboard@local"
cp -r "$here/driver" "$sandbox/data/gnome-shell/extensions/winv-test-driver@local"
glib-compile-schemas "$sandbox/data/gnome-shell/extensions/winv-clipboard@local/schemas"

env -u DISPLAY -u WAYLAND_DISPLAY -u DBUS_SESSION_BUS_ADDRESS \
    XDG_CONFIG_HOME="$sandbox/config" XDG_CACHE_HOME="$sandbox/cache" \
    XDG_DATA_HOME="$sandbox/data" XDG_RUNTIME_DIR="$sandbox/run" \
    WINV_TEST_PART="${1:-ui}" WINV_TEST_DIR="$out" HERE="$here" \
    timeout 55 dbus-run-session -- bash -c '
    gsettings set org.gnome.shell.keybindings toggle-message-tray "[\"<Super>m\"]"
    gsettings set org.gnome.shell welcome-dialog-last-shown-version 99
    main="\"winv-clipboard@local\","; [ "$WINV_TEST_PART" = control ] && main=
    gsettings set org.gnome.shell enabled-extensions "[$main\"winv-test-driver@local\"]"
    gnome-shell --headless --no-x11 --virtual-monitor 1280x800 --wayland-display winv-test \
        >"$WINV_TEST_DIR/shell.log" 2>&1 &
    shell=$!
    for _ in $(seq 100); do [ -S "$XDG_RUNTIME_DIR/winv-test" ] && break; sleep 0.1; done
    GDK_BACKEND=wayland WAYLAND_DISPLAY=winv-test /usr/bin/python3 "$HERE/client.py" "$WINV_TEST_DIR" \
        >"$WINV_TEST_DIR/client.log" 2>&1 &
    for _ in $(seq 400); do [ -f "$WINV_TEST_DIR/results" ] && break; sleep 0.1; done
    kill $shell; wait $shell || true' 2>"$out/dbus.log" || true

echo "output: $out"
[ -f "$out/results" ] || { echo "FAIL no results, see shell.log"; exit 1; }
cat "$out/results"
! grep -q FAIL "$out/results"
