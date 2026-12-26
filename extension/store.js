// Clipboard history. No GNOME Shell imports, so it can be tested with plain gjs.
//
// Like Windows, unpinned entries last until logout and pinned ones survive it.
// Images are files so the shell can thumbnail them: unpinned ones sit in the
// cache directory, emptied at login, pinned ones in the user's data directory.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

function ensureDir(path) {
    GLib.mkdir_with_parents(path, 0o700);
    GLib.chmod(path, 0o700);
}

function writePrivate(path, bytes) {
    Gio.File.new_for_path(path).replace_contents(bytes, null, false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
}

function hashOf(kind, bytes) {
    return `${kind}-${GLib.compute_checksum_for_bytes(GLib.ChecksumType.SHA256, bytes)}`;
}

export class HistoryStore {
    constructor({cacheDir, pinnedDir, maxItems = 0, maxBytes = 16 * 1024 * 1024}) {
        this._cacheDir = cacheDir;
        this._pinnedDir = pinnedDir;
        this._indexPath = GLib.build_filenamev([pinnedDir, 'pinned.json']);
        this.maxItems = maxItems; // 0 means no limit
        this.maxBytes = maxBytes;
        this.items = []; // newest first
        this.lastHash = null; // last thing captured, even if since deleted
        this.onChanged = null;

        ensureDir(cacheDir);
        ensureDir(pinnedDir);
        this._emptyCacheDir();
        this._loadPinned();
    }

    addText(text) {
        const bytes = new GLib.Bytes(encoder.encode(text));
        return this._add('text', bytes, {text});
    }

    addImage(mime, bytes) {
        return this._add('image', bytes, {mime});
    }

    get(hash) {
        return this.items.find(item => item.hash === hash) ?? null;
    }

    readImage(item) {
        const [, contents] = GLib.file_get_contents(item.path);
        return new GLib.Bytes(contents);
    }

    promote(hash) {
        const item = this.get(hash);
        if (!item || this.items[0] === item)
            return;
        this.items = [item, ...this.items.filter(i => i !== item)];
        this._changed(item.pinned);
    }

    togglePin(hash) {
        const item = this.get(hash);
        if (!item)
            return;
        if (item.kind === 'image') {
            const target = this._imagePath(item.pinned ? this._cacheDir : this._pinnedDir, hash);
            writePrivate(target, this.readImage(item).get_data());
            GLib.unlink(item.path);
            item.path = target;
        }
        item.pinned = !item.pinned;
        this._trim();
        this._changed(true);
    }

    remove(hash) {
        const item = this.get(hash);
        if (!item)
            return;
        this._drop(item);
        this._changed(item.pinned);
    }

    clearUnpinned() {
        this.items.filter(item => !item.pinned).forEach(item => this._drop(item));
        this._changed(false);
    }

    setLimits(maxItems, maxBytes) {
        this.maxItems = maxItems;
        this.maxBytes = maxBytes;
        this._trim();
        this._changed(false);
    }

    _add(kind, bytes, fields) {
        const size = bytes.get_size();
        if (size === 0 || size > this.maxBytes)
            return null;

        const hash = hashOf(kind, bytes);
        this.lastHash = hash;
        if (this.get(hash)) {
            this.promote(hash);
            return hash;
        }

        const item = {kind, hash, pinned: false, ...fields};
        if (kind === 'image') {
            item.path = this._imagePath(this._cacheDir, hash);
            writePrivate(item.path, bytes.get_data());
        }
        this.items.unshift(item);
        this._trim();
        this._changed(false);
        return hash;
    }

    _trim() {
        if (this.maxItems === 0)
            return;
        this.items.filter(item => !item.pinned)
            .slice(this.maxItems)
            .forEach(item => this._drop(item));
    }

    _drop(item) {
        this.items = this.items.filter(i => i !== item);
        if (item.path)
            GLib.unlink(item.path);
    }

    _imagePath(dir, hash) {
        return GLib.build_filenamev([dir, hash]);
    }

    _changed(pinsChanged) {
        if (pinsChanged)
            this._savePinned();
        this.onChanged?.();
    }

    _savePinned() {
        const pinned = this.items.filter(item => item.pinned)
            .map(({kind, hash, text, mime}) => ({kind, hash, text, mime}));
        writePrivate(this._indexPath, encoder.encode(JSON.stringify(pinned)));
    }

    _loadPinned() {
        if (!GLib.file_test(this._indexPath, GLib.FileTest.EXISTS))
            return;
        try {
            const [, contents] = GLib.file_get_contents(this._indexPath);
            for (const entry of JSON.parse(decoder.decode(contents))) {
                const item = {...entry, pinned: true};
                if (item.kind === 'image') {
                    item.path = this._imagePath(this._pinnedDir, item.hash);
                    if (!GLib.file_test(item.path, GLib.FileTest.EXISTS))
                        continue;
                }
                this.items.push(item);
            }
        } catch (e) {
            // Keep the unreadable file for recovery instead of overwriting it.
            GLib.rename(this._indexPath, `${this._indexPath}.broken`);
            logError(e, 'winv-clipboard: could not read pinned entries');
        }
    }

    _emptyCacheDir() {
        const dir = Gio.File.new_for_path(this._cacheDir);
        const children = dir.enumerate_children('standard::name',
            Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS, null);
        for (let info = children.next_file(null); info; info = children.next_file(null))
            children.get_child(info).delete(null);
        children.close(null);
    }
}
