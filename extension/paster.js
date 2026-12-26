// Puts an entry back on the clipboard and presses the paste keys.
import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import St from 'gi://St';

// Physical keys (evdev codes), so pasting also works on non-Latin layouts.
const KEY_LEFTCTRL = 29;
const KEY_LEFTSHIFT = 42;
const KEY_V = 47;

const TERMINALS = /term|konsole|kitty|alacritty|tilix|ghostty|ptyxis|kgx|org\.gnome\.console|^foot/i;
const HELD_MODIFIERS = Clutter.ModifierType.SHIFT_MASK | Clutter.ModifierType.CONTROL_MASK |
    Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.MOD4_MASK | Clutter.ModifierType.SUPER_MASK;
const POLL_MS = 50;
const MAX_POLLS = 40;

export class Paster {
    constructor() {
        this._keyboard = Clutter.get_default_backend().get_default_seat()
            .create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._timeoutId = 0;
    }

    destroy() {
        this._cancel();
        this._keyboard = null;
    }

    copy(store, item) {
        const clipboard = St.Clipboard.get_default();
        if (item.kind === 'text')
            clipboard.set_text(St.ClipboardType.CLIPBOARD, item.text);
        else
            clipboard.set_content(St.ClipboardType.CLIPBOARD, item.mime, store.readImage(item));
    }

    // Waits for `window` to have focus again and for the user to let go of Super
    // and friends, which would otherwise turn Ctrl+V into another shortcut. If
    // that does not happen, nothing is pressed: the entry is on the clipboard,
    // and a paste into some other window would be worse than none.
    pasteSoon(kind, window) {
        this._cancel();
        if (!window)
            return;
        let polls = 0;
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
            const [, , modifiers] = global.get_pointer();
            const focused = global.display.focus_window === window;
            const ready = focused && !(modifiers & HELD_MODIFIERS);
            const closed = !window.get_compositor_private();
            if (!focused && !closed)
                window.focus(global.get_current_time());
            if (!closed && (++polls < 2 || (!ready && polls < MAX_POLLS)))
                return GLib.SOURCE_CONTINUE;
            this._timeoutId = 0;
            if (ready && !closed)
                this._pressPaste(kind, window);
            return GLib.SOURCE_REMOVE;
        });
    }

    _pressPaste(kind, window) {
        // Terminals paste text with Ctrl+Shift+V. For images they have no paste
        // of their own, but programs inside them may listen for plain Ctrl+V.
        const inTerminal = TERMINALS.test(window.get_wm_class() ?? '');
        const keys = inTerminal && kind === 'text'
            ? [KEY_LEFTCTRL, KEY_LEFTSHIFT, KEY_V] : [KEY_LEFTCTRL, KEY_V];

        const now = GLib.get_monotonic_time();
        for (const key of keys)
            this._keyboard.notify_key(now, key, Clutter.KeyState.PRESSED);
        for (const key of keys.reverse())
            this._keyboard.notify_key(now, key, Clutter.KeyState.RELEASED);
    }

    _cancel() {
        if (this._timeoutId)
            GLib.source_remove(this._timeoutId);
        this._timeoutId = 0;
    }
}
