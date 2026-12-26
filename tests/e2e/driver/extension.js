import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

const DIR = GLib.getenv('WINV_TEST_DIR');
const SUPER = 125, V = 47, ENTER = 28, DOWN = 108, ESC = 1, DEL = 111, CTRL = 29, C = 46;
const sleep = ms => new Promise(r => GLib.timeout_add(0, ms, () => { r(); return false; }));
async function until(test, ms = 4000) {
    for (let t = 0; t < ms; t += 50) {
        if (test())
            return true;
        await sleep(50);
    }
    return !!test();
}
const read = name => {
    try {
        return new TextDecoder().decode(GLib.file_get_contents(`${DIR}/${name}`)[1]);
    } catch {
        return '';
    }
};

export default class Driver extends Extension {
    enable() {
        this._out = [];
        this._run().catch(e => this._out.push(`FAIL exception: ${e}\n${e.stack}`)).finally(() => {
            GLib.file_set_contents(`${DIR}/focus.log`, this._focusLog.join('\n'));
            GLib.file_set_contents(`${DIR}/results`, `${this._out.join('\n')}\n`);
        });
    }

    disable() {}

    check(name, ok, extra = '') {
        this._out.push(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${extra}`}`);
    }

    async keys(...codes) {
        for (const c of codes) {
            this._kb.notify_key(GLib.get_monotonic_time(), c, 1);
            await sleep(20);
        }
        for (const c of codes.reverse()) {
            this._kb.notify_key(GLib.get_monotonic_time(), c, 0);
            await sleep(20);
        }
        await sleep(250);
    }

    async click(x, y) {
        this._mouse.notify_absolute_motion(GLib.get_monotonic_time(), x, y);
        await sleep(80);
        this._mouse.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, 1);
        await sleep(40);
        this._mouse.notify_button(GLib.get_monotonic_time(), Clutter.BUTTON_PRIMARY, 0);
        await sleep(400);
    }

    async shot(name) {
        const stream = Gio.File.new_for_path(`${DIR}/${name}.png`).replace(null, false, 0, null);
        await new Promise(r => new Shell.Screenshot().screenshot(false, stream, r));
        stream.close(null);
    }

    async copy(cmd, test, ms = 4000) {
        GLib.file_set_contents(`${DIR}/command`, cmd);
        if (await until(test, ms) || !cmd.match(/^(text|image)/))
            return test();
        GLib.file_set_contents(`${DIR}/command`, cmd); // GNOME dropped it, see _stress
        return until(test, ms);
    }

    async _run() {
        const seat = Clutter.get_default_backend().get_default_seat();
        this._kb = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        this._mouse = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        await until(() => !Main.layoutManager._startingUp, 10000);
        Main.overview.hide();
        const part = GLib.getenv('WINV_TEST_PART');
        const ext = Main.extensionManager.lookup('winv-clipboard@local');
        if (!part.startsWith('control'))
            this.check('extension active', ext?.state === 1, `${ext?.state} ${ext?.error}`);
        const panel = ext?.stateObj?._panel, store = panel?._store;
        this._focusLog = [];
        const started = GLib.get_monotonic_time();
        const note = what => this._focusLog.push(
            `${Math.round((GLib.get_monotonic_time() - started) / 1000)}ms ${what} ` +
            `panel=${panel?.isOpen} modal=${Main.modalCount}`);
        global.display.connect('notify::focus-window', () => note(`focus -> ${global.display.focus_window?.title}`));
        const windows = [];
        global.display.connect('window-created', (_d, w) => {
            windows.push(w);
            note('window created');
        });

        // Ubuntu's desktop icons start late and take focus, so let them finish first.
        // They hide from the shell's window list, hence the list kept above.
        const find = test => windows.find(test);
        const client = () => find(w => w.title === 'client');
        await until(() => client() && find(w => w.title?.startsWith('Desktop Icons')), 10000);
        await until(() => !Main.overview.visible);
        await until(() => global.display.focus_window?.title?.startsWith('Desktop Icons'), 2000);
        client()?.activate(global.get_current_time());
        this.check('client has focus',
            await until(() => global.display.focus_window?.title === 'client'));
        this._mouse.notify_absolute_motion(GLib.get_monotonic_time(), 500, 200);
        if (part === 'ui')
            await this._ui(ext, panel, store, find);
        else
            await this._stress(part, store);
        if (part === 'stress')
            await this._large(panel, store);
    }

    // Many quick copies, each made with a real Ctrl+C. Judged against what the
    // system clipboard really holds. 'control' runs without the extension, and
    // 'keyless' lets the app copy with no key press.
    async _stress(part, store) {
        const lost = [], unrecorded = [];
        const systemText = () => new Promise(r => St.Clipboard.get_default().get_text(
            St.ClipboardType.CLIPBOARD, (_c, text) => r(text)));
        for (let i = 0; i < 40; i++) {
            const text = `item ${i}`;
            if (part === 'stress') {
                GLib.file_set_contents(`${DIR}/on-ctrl-c`, `text:${text}`);
                await this.keys(CTRL, C);
            } else {
                GLib.file_set_contents(`${DIR}/command`, `text:${text}`);
                await sleep(250);
            }
            if (await systemText() !== text)
                lost.push(i);
            else if (store && store.items[0]?.text !== text)
                unrecorded.push(i);
        }
        // GNOME itself drops a rare copy in this headless setup, extension or not
        // (compare with 'control'), so that is reported but is not a failure.
        this._out.push(`note ${40 - lost.length} of 40 copies reached the system clipboard (${part})`);
        this.check('most copies reached the system clipboard', lost.length <= 5, `lost: ${lost}`);
        if (store)
            this.check('history recorded every one of them', unrecorded.length === 0, `missed: ${unrecorded}`);
    }

    async _large(panel, store) {
        for (let i = 0; i < 3000; i++)
            store.addText(`large history entry ${i}`);
        const start = GLib.get_monotonic_time();
        panel.open();
        const ms = Math.round((GLib.get_monotonic_time() - start) / 1000);
        this._out.push(`note opening with ${store.items.length} entries took ${ms} ms`);
        this.check('large history opens quickly', ms < 300 && store.items.length >= 3000);
        await sleep(300);
        const first = panel._cards.length;
        this.check('only the first entries are built', first < 200, `${first}`);
        const bar = panel._scroll.vadjustment;
        bar.value = bar.upper - bar.page_size;
        await sleep(300);
        const scrolled = panel._cards.length;
        this.check('scrolling loads more', scrolled > first, `${scrolled}`);
        panel._focus(scrolled - 1);
        await this.keys(DOWN);
        this.check('arrow key goes past the loaded entries',
            panel._cards.length > scrolled && panel._focusedIndex() === scrolled, `${panel._focusedIndex()}`);
        await this.keys(DEL);
        this.check('deleting deep in the list keeps the place',
            panel._focusedIndex() === scrolled, `${panel._focusedIndex()}`);
        await this.shot('large');
        panel.close();
    }

    async _ui(ext, panel, store, find) {
        this.check('text captured', await this.copy('text:first', () => store.items[0]?.text === 'first'));
        this.check('second text captured', await this.copy('text:second', () => store.items[0]?.text === 'second'));
        this.check('image captured', await this.copy('image', () => store.items[0]?.kind === 'image'));
        await this.copy('secret:hunter2', () => false, 800);
        this.check('password hint skipped', !store.items.some(i => i.text === 'hunter2'));
        const long = 'https://example.com/a/very/long/link?with=lots&of=parameters '.repeat(8);
        this.check('long text captured', await this.copy(`text:${long}`, () => store.items[0]?.text === long));

        // Record what happens around each paste, to explain a failure.
        const paster = ext.stateObj._paster, trace = [];
        const state = () => `focus=${global.display.focus_window?.title} ` +
            `stageFocus=${global.stage.get_key_focus()} modifiers=${global.get_pointer()[2]}`;
        for (const name of ['pasteSoon', '_pressPaste']) {
            const original = paster[name].bind(paster);
            paster[name] = (kind, window) => {
                trace.push(`${name}(${kind}) ${state()}`);
                original(kind, window);
            };
        }
        const explain = () => `\n  ${this._focusLog.join('\n  ')}\n  ${trace.join('\n  ')}\n  now ${state()}\n  app saw: ${read('keys').replaceAll('\n', ' ')}\n  pasted: ${read('pasted')}`;

        const focused = () => global.display.focus_window?.title === 'client';
        this.check('client focused before opening', focused(), state());
        await this.keys(SUPER, V);
        this.check('Win+V opens panel', panel.isOpen);
        await sleep(400);
        await this.shot('panel');
        const [tw, th] = panel._cards[1].child.first_child.child.allocation.get_size();
        this.check('thumbnail keeps the image proportions', Math.abs(tw / th - 320 / 180) < 0.03, `${tw}x${th}`);
        await this.keys(SUPER, V);
        this.check('Win+V again closes', !panel.isOpen);
        await this.keys(SUPER, V);
        await this.keys(ESC);
        this.check('Escape closes', !panel.isOpen);

        await this.keys(SUPER, V);
        await this.keys(DOWN);
        await this.keys(ENTER);
        this.check('image pasted into app',
            await until(() => read('pasted').includes('image:320x180')), explain());
        await this.keys(SUPER, V);
        for (let i = 0; i < 3; i++)
            await this.keys(DOWN);
        await this.keys(ENTER);
        this.check('oldest text pasted into app',
            await until(() => read('pasted').includes('text:first')), explain());
        this.check('pasted entry moved to top, no duplicate',
            store.items[0].text === 'first' && store.items.length === 4);

        await this.keys(SUPER, V);
        const [cx, cy] = panel._cards[1].get_transformed_position();
        const want = store.items[1];
        await this.click(cx + 60, cy + 25);
        this.check('mouse click picks entry', !panel.isOpen && store.items[0] === want);

        // Desktop icons sometimes grab focus; the paste must still reach the app.
        const pastes = () => read('pasted').trim().split('\n').length;
        const count = pastes();
        await this.keys(SUPER, V);
        find(w => w.title?.startsWith('Desktop Icons')).focus(global.get_current_time());
        const stolen = !focused();
        await this.keys(ENTER);
        this.check('paste reaches the app after focus was stolen',
            stolen && await until(() => pastes() === count + 1), `stolen=${stolen} ${explain()}`);

        await this.keys(SUPER, V);
        const pinned = store.items[0];
        const pin = panel._cards[0].child.last_child.last_child;
        const [px, py] = pin.get_transformed_position();
        await this.click(px + 10, py + 10);
        this.check('pin button pins without closing', pinned.pinned && panel.isOpen);
        const [bx, by] = panel._clearButton.get_transformed_position();
        await this.click(bx + 10, by + 10);
        this.check('Clear all keeps pinned', store.items.length === 1 && store.items[0] === pinned);
        await this.keys(DEL);
        this.check('Delete key removes entry', store.items.length === 0 && panel.isOpen);
        await this.shot('empty');
        await this.click(5, 700);
        this.check('click outside closes', !panel.isOpen);

        await this.copy('text:deleted', () => store.items[0]?.text === 'deleted');
        store.clearUnpinned();
        await this.copy('quit', () => false, 1000);
        this.check('cleared entry stays gone when app quits', store.items.length === 0);

        // Same thing GNOME does on lock and unlock.
        store.addText('kept');
        ext.stateObj.disable();
        ext.stateObj.enable();
        this.check('history survives screen lock',
            ext.stateObj._panel._store.items.some(i => i.text === 'kept'));
    }
}
