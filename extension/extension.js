import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ClipboardMonitor} from './monitor.js';
import {ClipboardPanel} from './panel.js';
import {Paster} from './paster.js';
import {HistoryStore} from './store.js';

const SHORTCUT = 'toggle-clipboard';
const DIR_NAME = 'winv-clipboard';

// Kept outside the extension object on purpose: GNOME disables extensions while
// the screen is locked, and the history should still be there after unlocking.
let store = null;

export default class WinVClipboardExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        store ??= new HistoryStore({
            cacheDir: GLib.build_filenamev([GLib.get_user_cache_dir(), DIR_NAME]),
            pinnedDir: GLib.build_filenamev([GLib.get_user_data_dir(), DIR_NAME]),
        });
        this._applyLimits();
        this._settings.connectObject(
            'changed::max-items', () => this._applyLimits(),
            'changed::max-item-mb', () => this._applyLimits(), this);

        this._monitor = new ClipboardMonitor(store);
        this._paster = new Paster();
        this._panel = new ClipboardPanel(store, (item, window) => {
            this._paster.copy(store, item);
            store.promote(item.hash);
            this._paster.pasteSoon(item.kind, window);
        });

        Main.wm.addKeybinding(SHORTCUT, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW | Shell.ActionMode.POPUP,
            () => this._panel.toggle());
    }

    disable() {
        Main.wm.removeKeybinding(SHORTCUT);
        this._panel.close();
        this._panel = null;
        this._paster.destroy();
        this._paster = null;
        this._monitor.destroy();
        this._monitor = null;
        this._settings.disconnectObject(this);
        this._settings = null;
    }

    _applyLimits() {
        store.setLimits(this._settings.get_int('max-items'),
            this._settings.get_int('max-item-mb') * 1024 * 1024);
    }
}
