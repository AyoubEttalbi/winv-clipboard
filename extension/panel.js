// The popup that opens on Win+V.
import Clutter from 'gi://Clutter';
import GdkPixbuf from 'gi://GdkPixbuf';
import Gio from 'gi://Gio';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ensureActorVisibleInScrollView} from 'resource:///org/gnome/shell/misc/animationUtils.js';

// Cards are built in batches, so opening stays quick however long the history is.
const BATCH = 40;
const LOAD_AHEAD_PX = 300;
const PREVIEW_CHARS = 400;
const THUMB_WIDTH = 270;
const THUMB_HEIGHT = 120;
const POINTER_GAP = 12;

export class ClipboardPanel {
    constructor(store, onChosen) {
        this._store = store;
        this._onChosen = onChosen;
        this._backdrop = null;
        this._grab = null;
        this._cards = [];
    }

    get isOpen() {
        return this._backdrop !== null;
    }

    toggle() {
        if (this.isOpen)
            this.close();
        else
            this.open();
    }

    open() {
        // Where the user was working: the paste must land there and nowhere else.
        this._target = global.display.focus_window;

        // A see-through layer over the whole screen: clicking it closes the popup.
        this._backdrop = new St.Widget({
            reactive: true,
            can_focus: true,
            width: global.stage.width,
            height: global.stage.height,
        });
        this._backdrop.connect('button-press-event', () => {
            this.close();
            return Clutter.EVENT_STOP;
        });
        this._backdrop.connect('key-press-event', (_a, event) => this._onKeyPress(event));

        this._box = new St.BoxLayout({
            style_class: 'winv-panel',
            vertical: true,
            reactive: true,
        });
        this._box.connect('button-press-event', () => Clutter.EVENT_STOP);
        this._backdrop.add_child(this._box);

        const header = new St.BoxLayout({style_class: 'winv-header'});
        header.add_child(new St.Label({
            text: 'Clipboard',
            style_class: 'winv-title',
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        }));
        this._clearButton = new St.Button({
            label: 'Clear all',
            style_class: 'winv-clear',
            can_focus: true,
        });
        this._clearButton.connect('clicked', () => this._store.clearUnpinned());
        header.add_child(this._clearButton);
        this._box.add_child(header);

        this._list = new St.BoxLayout({style_class: 'winv-list', vertical: true});
        this._scroll = new St.ScrollView({
            style_class: 'winv-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
            y_expand: true,
            child: this._list,
        });
        this._box.add_child(this._scroll);
        const position = this._scroll.vadjustment;
        position.connect('notify::value', () => {
            if (position.value + position.page_size >= position.upper - LOAD_AHEAD_PX)
                this._loadMore();
        });

        Main.uiGroup.add_child(this._backdrop);
        this._grab = Main.pushModal(this._backdrop, {actionMode: Shell.ActionMode.POPUP});
        if (this._grab.get_seat_state() === Clutter.GrabState.NONE) {
            this.close(); // another program holds the keyboard
            return;
        }

        this._store.onChanged = () => this._refresh();
        this._refresh();
        this._place();
    }

    close() {
        if (!this.isOpen)
            return;
        this._store.onChanged = null;
        Main.popModal(this._grab);
        this._grab = null;
        this._backdrop.destroy();
        this._backdrop = null;
        this._cards = [];
    }

    _place() {
        const [x, y] = global.get_pointer();
        const area = Main.layoutManager.getWorkAreaForMonitor(
            Main.layoutManager.currentMonitor.index);
        const [width, height] = this._box.get_size();
        const clamp = (value, start, room) => Math.max(start, Math.min(value, start + room));
        this._box.set_position(
            clamp(x + POINTER_GAP, area.x, area.width - width),
            clamp(y + POINTER_GAP, area.y, area.height - height));
    }

    _refresh() {
        const previous = Math.max(0, this._focusedIndex());
        this._list.destroy_all_children();
        const count = Math.max(BATCH, this._cards.length);
        this._cards = [];
        this._loadMore(count);
        this._clearButton.visible = this._store.items.some(item => !item.pinned);

        if (this._cards.length === 0) {
            const empty = new St.Label({
                text: 'Nothing here yet.\nCopy some text or an image and it will show up.',
                style_class: 'winv-empty',
                x_expand: true,
            });
            empty.clutter_text.line_wrap = true;
            this._list.add_child(empty);
            this._backdrop.grab_key_focus();
            return;
        }
        this._focus(previous);
    }

    _loadMore(count = BATCH) {
        const start = this._cards.length;
        for (const item of this._store.items.slice(start, start + count)) {
            const card = this._makeCard(item);
            this._cards.push(card);
            this._list.add_child(card);
        }
    }

    _makeCard(item) {
        const row = new St.BoxLayout({x_expand: true});
        const card = new St.Button({
            style_class: item.pinned ? 'winv-card winv-pinned' : 'winv-card',
            can_focus: true,
            x_expand: true,
            child: row,
        });
        card.connect('clicked', () => this._choose(item));
        card.connect('key-focus-in', () => ensureActorVisibleInScrollView(this._scroll, card));

        row.add_child(item.kind === 'image' ? this._makeThumbnail(item) : this._makePreview(item));

        const actions = new St.BoxLayout({
            vertical: true,
            style_class: 'winv-actions',
            y_align: Clutter.ActorAlign.START,
        });
        actions.add_child(this._makeAction('edit-delete-symbolic', 'Delete',
            () => this._store.remove(item.hash)));
        actions.add_child(this._makeAction('view-pin-symbolic', item.pinned ? 'Unpin' : 'Pin',
            () => this._store.togglePin(item.hash)));
        row.add_child(actions);
        return card;
    }

    _makePreview(item) {
        const label = new St.Label({
            text: item.text.trim().slice(0, PREVIEW_CHARS) || '(blank space)',
            style_class: 'winv-text',
            x_expand: true,
            y_align: Clutter.ActorAlign.START,
        });
        label.clutter_text.set({
            line_wrap: true,
            line_wrap_mode: Pango.WrapMode.WORD_CHAR,
            ellipsize: Pango.EllipsizeMode.END,
        });
        return label;
    }

    _makeThumbnail(item) {
        const bin = new St.Bin({
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
            y_align: Clutter.ActorAlign.CENTER,
        });
        const [format, width, height] = GdkPixbuf.Pixbuf.get_file_info(item.path);
        if (!format) { // no loader for this image type, but it can still be pasted
            bin.child = new St.Icon({icon_name: 'image-x-generic-symbolic', icon_size: 48});
            return bin;
        }
        // Size the thumbnail here: left to the layout, it gets stretched.
        const fit = Math.min(THUMB_WIDTH / width, THUMB_HEIGHT / height, 1);
        const thumbWidth = Math.max(1, Math.round(width * fit));
        const thumbHeight = Math.max(1, Math.round(height * fit));
        const {scaleFactor} = St.ThemeContext.get_for_stage(global.stage);
        bin.child = St.TextureCache.get_default().load_file_async(
            Gio.File.new_for_path(item.path), thumbWidth, thumbHeight, scaleFactor, 1);
        bin.child.set_size(thumbWidth * scaleFactor, thumbHeight * scaleFactor);
        return bin;
    }

    _makeAction(iconName, name, callback) {
        const button = new St.Button({
            style_class: 'winv-action',
            can_focus: true,
            accessible_name: name,
            child: new St.Icon({icon_name: iconName, style_class: 'winv-icon'}),
        });
        button.connect('clicked', callback);
        return button;
    }

    _choose(item) {
        this.close();
        this._onChosen(item, this._target);
    }

    _focusedIndex() {
        const focus = global.stage.get_key_focus();
        return this._cards.findIndex(card => focus && card.contains(focus));
    }

    _focus(index) {
        if (index >= this._cards.length)
            this._loadMore();
        this._cards[Math.max(0, Math.min(index, this._cards.length - 1))]?.grab_key_focus();
    }

    _onKeyPress(event) {
        const index = this._focusedIndex();
        switch (event.get_key_symbol()) {
        case Clutter.KEY_Escape:
            this.close();
            break;
        case Clutter.KEY_Down:
            this._focus(index + 1);
            break;
        case Clutter.KEY_Up:
            this._focus(index - 1);
            break;
        case Clutter.KEY_Home:
            this._focus(0);
            break;
        case Clutter.KEY_End:
            this._focus(this._cards.length - 1);
            break;
        case Clutter.KEY_Delete:
            if (index >= 0)
                this._store.remove(this._store.items[index].hash);
            break;
        case Clutter.KEY_Tab:
        case Clutter.KEY_ISO_Left_Tab:
            this._backdrop.navigate_focus(global.stage.get_key_focus(),
                event.get_key_symbol() === Clutter.KEY_Tab
                    ? St.DirectionType.TAB_FORWARD : St.DirectionType.TAB_BACKWARD, true);
            break;
        }
        return Clutter.EVENT_STOP;
    }
}
